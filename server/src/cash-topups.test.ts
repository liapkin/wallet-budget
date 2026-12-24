import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seedToConfig } from '../../shared/src/seed.ts';

process.env.BUDGET_DB = ':memory:';
const { db, setConfig } = await import('./db.ts');
const { runPipeline } = await import('./pipeline.ts');
const { app } = await import('./main.ts');

test('cash top-ups list only ATM withdrawals not paired as a transfer from either side', async () => {
  const day = new Date(Date.now() - 86_400_000).toISOString();
  const ins = db.prepare(
    "INSERT INTO records (id, source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc, grp, is_dup, raw_json) VALUES (?, 'api', ?, ?, 'x', ?, ?, 'TRANSFER', 'ATM 1', ?, ?, 0, ?)",
  );
  const paired = (mirror: string) => JSON.stringify({ transfer: { type: 'paired', mirrorRecord: { id: mirror } } });
  ins.run(1, 'w1', 'Bank', -5000, 'Expenses', day, 'Cash withdrawal', '{}'); // unpaired
  ins.run(2, 'w2', 'Bank', -6000, 'Expenses', day, 'Cash withdrawal', paired('c2')); // paired on bank side
  ins.run(3, 'w3', 'Bank', -7000, 'Expenses', day, 'Cash withdrawal', '{}');
  ins.run(4, 'c3', 'Cash', 7000, 'Income', day, 'Cash withdrawal', paired('w3')); // paired, bank side not synced yet
  ins.run(5, 'w5', 'Bank', -1000, 'Expenses', day, 'Groceries', '{}'); // not a withdrawal
  ins.run(6, 'w6', 'Bank', -2000, 'Expenses', day, 'Cash withdrawal', '{"recordState":"uncleared"}'); // pending
  db.prepare("INSERT INTO accounts (id, name, balance_cents, currency, updated_at) VALUES ('acc-cash', 'Cash', 0, 'EUR', ?)").run(day);

  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const { port } = server.address() as { port: number };
    const body = await (await fetch(`http://127.0.0.1:${port}/api/cash-topups`)).json();
    assert.equal(body.cashAccountId, 'acc-cash');
    assert.deepEqual(body.items.map((r: { id: number }) => r.id), [1]);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/cash-topups/6`, { method: 'POST' })).status, 404);
  } finally {
    server.close();
  }
});

test('records filter by year and reject a malformed year', async () => {
  const ins = db.prepare(
    "INSERT INTO records (id, source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc, grp, month, is_dup, raw_json) VALUES (?, 'api', ?, 'Bank', 'x', -100, 'Expenses', 'Card', 'n', '2020-03-01T00:00:00Z', 'G', ?, 0, '{}')",
  );
  ins.run(901, 'y1', '2020-03');
  ins.run(902, 'y2', '2021-03');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/records`;
    const ids = ((await (await fetch(`${base}?year=2020`)).json()) as { id: number }[]).map((r) => r.id);
    assert.deepEqual(ids, [901]);
    assert.equal((await fetch(`${base}?year=20x`)).status, 400);
  } finally {
    server.close();
  }
});

test('cash splits: listing, validation, Wallet writes and no re-creation', async () => {
  const cfg = seedToConfig(JSON.parse(readFileSync(new URL('../../config/seed-config.example.json', import.meta.url), 'utf8')));
  cfg.allocation.payrollAccount = 'Payroll';
  cfg.allocation.goals.emergency.depositTo = 'Reserve';
  cfg.wallet.excludedGroups = ['Cash withdrawal', 'Transfer'];
  cfg.wallet.merchantKeywords = [{ keyword: 'ATM', group: 'Cash withdrawal' }];
  cfg.coreExpenses = [
    { key: 'rent', label: 'Rent', plan: 40000, source: 'wallet:Rent', cash: true },
    { key: 'gym', label: 'Gym', plan: 4000, source: 'wallet:Sport', cash: true },
  ];
  setConfig(cfg);
  db.exec('DELETE FROM records; DELETE FROM accounts');
  const acc = db.prepare("INSERT INTO accounts (id, name, balance_cents, currency, updated_at) VALUES (?, ?, 0, 'EUR', '')");
  acc.run('acc-cash', 'Cash');
  acc.run('acc-res', 'Reserve');
  const day = new Date(Date.now() - 86_400_000).toISOString();
  const ins = db.prepare(
    "INSERT INTO records (id, source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc, raw_json) VALUES (?, 'api', ?, ?, 'x', ?, 'Expenses', 'TRANSFER', 'ATM 1', ?, ?)",
  );
  const paired = (mirror: string) => JSON.stringify({ transfer: { type: 'paired', mirrorRecord: { id: mirror } } });
  ins.run(1, 'p1', 'Payroll', -50000, day, paired('c1'));
  ins.run(2, 'p2', 'Payroll', -6000, day, '{}'); // not yet added to Cash
  ins.run(3, 'o3', 'Other bank', -7000, day, paired('c3'));
  ins.run(4, 'p4', 'Payroll', -3000, day, paired('c4'));
  ins.run(5, 'p5', 'Payroll', -2000, day, JSON.stringify({ recordState: 'uncleared', ...JSON.parse(paired('c5')) }));
  runPipeline();

  process.env.WALLET_API_TOKEN = 'test-token';
  const real = globalThis.fetch;
  const sent: any[][] = [];
  let reply: (items: any[]) => Response;
  globalThis.fetch = (async (url: any, init?: any) => {
    if (!String(url).startsWith('https://rest.budgetbakers.com')) return real(url, init);
    sent.push(JSON.parse(init.body));
    return reply(sent.at(-1)!);
  }) as typeof fetch;
  const ok = (p: any, i: number) => ({
    inputIndex: i,
    success: true,
    ...(p.transfer ? { createdMirrorRecordId: `m${sent.length}-${i}` } : {}),
    record: {
      id: `n${sent.length}-${i}`, accountName: 'Cash', amount: p.amount, recordType: 'expense', recordDate: p.recordDate, note: p.note,
      ...(p.transfer ? { transfer: { type: 'paired', mirrorRecord: { id: `m${sent.length}-${i}` } } } : {}),
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/cash-splits`;
    const list = async () => (await (await fetch(base)).json()) as any;
    const split = (id: number, body: unknown) => fetch(`${base}/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    const first = await list();
    assert.deepEqual(first.items.map((r: any) => [r.id, r.paired]).sort(), [[1, true], [2, false], [4, true]]);
    assert.equal(first.emergency, 'Reserve');
    assert.deepEqual(first.items.find((r: any) => r.id === 4).parts.map((p: any) => p.cents), [3000, 0]);

    assert.equal((await split(1, { parts: [{ key: 'rent', cents: 40000 }], emergencyCents: 10001 })).status, 400);
    assert.equal((await split(1, { parts: [{ key: 'nope', cents: 100 }] })).status, 400);
    assert.equal((await split(1, { parts: [{ key: 'rent', cents: 1.5 }] })).status, 400);
    assert.equal((await split(1, { parts: [] })).status, 400);
    assert.equal((await split(2, { parts: [{ key: 'gym', cents: 100 }] })).status, 409);
    assert.equal((await split(3, { parts: [{ key: 'gym', cents: 100 }] })).status, 404);
    assert.equal((await split(5, { parts: [{ key: 'gym', cents: 100 }] })).status, 404);
    assert.equal((await fetch(`${base}/5/skip`, { method: 'POST' })).status, 404);
    assert.equal(sent.length, 0);

    // nothing written: stays retryable
    reply = () => new Response('{}', { status: 400 });
    assert.equal((await split(1, { parts: [{ key: 'rent', cents: 40000 }] })).status, 502);
    assert.ok((await list()).items.some((r: any) => r.id === 1));

    reply = (items) => Response.json({ results: items.map(ok) });
    const body = { parts: [{ key: 'rent', cents: 40000 }, { key: 'gym', cents: 4000 }], emergencyCents: 6000 };
    const [a, b] = await Promise.all([split(1, body), split(1, body)]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].map((p) => [p.accountId, p.amount.value, p.transfer?.accountId]), [['acc-cash', -400, undefined], ['acc-cash', -40, undefined], ['acc-cash', -60, 'acc-res']]);
    const made = db.prepare('SELECT grp FROM records WHERE created_in_app=1 ORDER BY amount_cents').all().map((r: any) => r.grp);
    assert.deepEqual(made, ['Rent', 'Transfer', 'Sport']);
    // the other side of the transfer arrives by sync and is not income
    db.prepare("INSERT INTO records (source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc, raw_json) VALUES ('api', 'm2-2', 'Reserve', 'x', 6000, 'Income', 'CASH', '', ?, ?)").run(day, paired('n2-2'));
    runPipeline();
    assert.equal((db.prepare("SELECT grp FROM records WHERE ext_id='m2-2'").get() as { grp: string }).grp, 'Transfer');

    // partial failure: decided, so what was written is not written twice
    reply = (items) => Response.json({ results: items.map((p, i) => (i ? { inputIndex: i, success: false, error: 'nope' } : ok(p, i))) }, { status: 207 });
    const partial = await split(4, { parts: [{ key: 'rent', cents: 1000 }, { key: 'gym', cents: 1000 }] });
    assert.equal(partial.status, 502);
    assert.match(((await partial.json()) as { error: string }).error, /Gym/);
    assert.equal((await split(4, { parts: [{ key: 'gym', cents: 1000 }] })).status, 409);

    assert.equal((await fetch(`${base}/2/skip`, { method: 'POST' })).status, 204);
    assert.deepEqual((await list()).items, []);
  } finally {
    globalThis.fetch = real;
    server.close();
  }
});

test('after a sync, recent ATM withdrawals get their Cash side once, without confirmation', async (t) => {
  db.exec('DELETE FROM records; DELETE FROM accounts; DELETE FROM cash_topups');
  db.prepare("INSERT INTO accounts (id, name, balance_cents, currency, updated_at) VALUES ('acc-cash', 'Cash', 0, 'EUR', '')").run();
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const ins = db.prepare(
    "INSERT INTO records (source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc, grp, is_dup, raw_json) VALUES ('api', ?, ?, 'x', ?, ?, 'TRANSFER', 'ATM 1', ?, 'Cash withdrawal', 0, '{}')",
  );
  ins.run('new', 'Bank', -5000, 'Expenses', ago(1));
  ins.run('old', 'Bank', -6000, 'Expenses', ago(8));
  ins.run('hand', 'Bank', -7000, 'Expenses', ago(2));
  ins.run('typed', 'Cash', 7000, 'Income', ago(4)); // entered by hand, 2 days apart
  ins.run('pending', 'Bank', -8000, 'Expenses', ago(1));
  const state = db.prepare("UPDATE records SET raw_json=json_object('recordState', ?) WHERE ext_id='pending'");
  state.run('uncleared');

  process.env.WALLET_API_TOKEN = 'test-token';
  const sent: any[] = [];
  let status = 200;
  t.mock.method(globalThis, 'fetch', async (_url: any, init?: any) => {
    const [p] = JSON.parse(init.body);
    sent.push(p);
    if (status !== 200) return new Response('{}', { status });
    const record = { id: `m${sent.length}`, accountName: 'Cash', amount: p.amount, recordType: 'income', recordDate: p.recordDate, transfer: { mirrorRecord: { id: p.transfer.recordId } } };
    return Response.json({ results: [{ success: true, record }] });
  });
  const log = t.mock.method(console, 'error', () => undefined);
  const { runSyncStep } = await import('./sync.ts');
  const put = db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)');
  const finishSync = async () => {
    put.run('sync_cursor', JSON.stringify({ stage: 'pipeline', inserted: 0, updated: 0, deleted: 0 }));
    put.run('sync_job', JSON.stringify({ status: 'running' }));
    put.run('pipeline_dirty', '1');
    return runSyncStep();
  };

  process.env.DEMO = '1';
  await finishSync();
  delete process.env.DEMO;
  assert.equal(sent.length, 0);

  assert.equal((await finishSync()).status, 'succeeded');
  assert.deepEqual(sent.map((p) => [p.accountId, p.amount.value, p.transfer]), [['acc-cash', 50, { pairingMode: 'existing', recordId: 'new' }]]);
  assert.equal((db.prepare("SELECT grp FROM records WHERE ext_id='m1'").get() as { grp: string }).grp, 'Cash withdrawal');

  const balance = () => (db.prepare("SELECT balance_cents AS c FROM accounts WHERE name='Cash'").get() as { c: number }).c;
  assert.equal(balance(), 5000, 'the balance follows at once');

  // deleted in Wallet by the user: not recreated
  db.prepare("DELETE FROM records WHERE ext_id='m1'").run();
  await finishSync();
  assert.equal(sent.length, 1);

  // once cleared, a later sync picks it up
  state.run('cleared');
  await finishSync();
  assert.deepEqual(sent.map((p) => p.transfer.recordId), ['new', 'pending']);

  // a failed attempt does not fail the sync and is not retried
  ins.run('fail', 'Bank', -1000, 'Expenses', ago(1));
  status = 500;
  const failed = await finishSync();
  assert.equal(failed.status, 'succeeded');
  assert.equal(failed.warnings?.length, 1);
  assert.equal(log.mock.callCount(), 1);
  await finishSync();
  assert.equal(sent.length, 3);
  assert.equal(balance(), 13000, 'a failed attempt adds nothing');
});
