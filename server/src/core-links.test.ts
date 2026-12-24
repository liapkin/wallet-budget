import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { athensDay } from '../../shared/src/month.ts';

process.env.BUDGET_DB = ':memory:';
process.env.DEMO = '1'; // seeds from the example config, never the personal one
process.env.WALLET_API_TOKEN = 'fictional-test-token';
const { db, getConfig, setConfig } = await import('./db.ts');
const { app } = await import('./main.ts');
const { weeklyFacts } = await import('./outlook.ts');

const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
after(() => server.close());

const call = async (path: string, method = 'GET', body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  assert.doesNotMatch(text, /payee|SECRET/i);
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
};

const now = new Date().toISOString();
const month = athensDay(now).slice(0, 7);
const add = (id: number, note: string, grp: string, { cents = 1000, type = 'Expenses', source = 'api', dup = 0, at = month } = {}) => {
  db.prepare(`INSERT INTO records (id, source, ext_id, account, category, amount_cents, type, payment_type, note, payee, date_utc, is_dup, grp, month, raw_json)
    VALUES (?, ?, ?, 'Bank', '', ?, ?, 'CASH', ?, 'SECRET PAYEE', ?, ?, ?, ?, '{}')`)
    .run(id, source, `ext-${id}`, type === 'Income' ? cents : -cents, type, note, now, dup, grp, at);
};
const link = (id: number, key: string | null) => call(`/api/records/${id}/core`, 'PUT', { key });
const summary = async () => (await call('/api/summary')).body;
const links = () => db.prepare('SELECT record_id AS id, key FROM core_links ORDER BY record_id').all().map((r) => ({ ...r }));

const base = getConfig();
beforeEach(() => {
  db.exec('DELETE FROM records; DELETE FROM core_links; DELETE FROM cash_splits; DELETE FROM core_actuals');
  setConfig({
    ...base,
    coreExpenses: [
      { key: 'cleaner', label: 'Καθαρίστρια / Cleaner', plan: 5000, source: 'manual' },
      { key: 'food', label: 'Food', plan: 20_000, source: 'wallet:Groceries' },
    ],
    allocation: { ...base.allocation, funGroups: ['Fun'], funPerMonth: 1500 },
    wallet: { ...base.wallet, excludedGroups: ['Transfer', 'Cash withdrawal', 'Investing'] },
  });
});

test('link, summary, coreKey on rows, unlink', async () => {
  add(1, 'MARIA', 'Fun', { cents: 3000 });
  const made = await link(1, 'cleaner');
  assert.deepEqual([made.status, made.body.coreKey, made.body.grp], [200, 'cleaner', 'Fun']);
  const s = await summary();
  assert.deepEqual(s.linked, { [month]: { cleaner: { Fun: 3000 } } });
  assert.equal(s.spend[month].Fun.cents, 3000, 'spend by group is unchanged');
  assert.equal((await call(`/api/records?month=${month}`)).body[0].coreKey, 'cleaner');

  assert.equal((await link(1, null)).body.coreKey, null);
  assert.deepEqual((await summary()).linked, {});
  assert.equal((await call(`/api/records?month=${month}`)).body[0].coreKey, null);
});

test('linked records stop counting as fun on the server too', async () => {
  add(1, 'MARIA', 'Fun', { cents: 3000 });
  assert.equal(weeklyFacts().budget, 'over');
  await link(1, 'cleaner');
  assert.equal(weeklyFacts().budget, 'within');
});

test('rejects unknown records, non-expenses, duplicates, unknown keys and split withdrawals', async () => {
  add(1, 'PAY', 'Income', { type: 'Income' });
  add(2, 'DUP', 'Fun', { dup: 1 });
  add(3, 'ATM', 'Cash withdrawal');
  add(4, 'ATM', 'Cash withdrawal');
  assert.equal((await link(99, 'cleaner')).status, 404);
  assert.equal((await link(99, null)).status, 404);
  assert.equal((await link(1, 'cleaner')).status, 400);
  assert.equal((await link(2, 'cleaner')).status, 400);
  assert.equal((await link(3, 'nope')).status, 400);
  assert.equal((await call('/api/records/3/core', 'PUT', {})).status, 400);
  db.exec("INSERT INTO cash_splits (record_id, decision) VALUES (3, 'split'), (4, 'skip')");
  assert.equal((await link(3, 'cleaner')).status, 400);
  assert.equal((await link(4, 'cleaner')).status, 200);
  assert.deepEqual(links(), [{ id: 4, key: 'cleaner' }]);
});

test('a link is void once the withdrawal is split, a duplicate, or its line is gone', async () => {
  add(1, 'ATM', 'Cash withdrawal');
  add(2, 'MARIA', 'Fun');
  add(3, 'MARIA', 'Fun');
  for (const id of [1, 2, 3]) await link(id, id === 3 ? 'food' : 'cleaner');
  db.exec("INSERT INTO cash_splits (record_id, decision) VALUES (1, 'split')");
  db.prepare('UPDATE records SET is_dup=1 WHERE id=2').run();
  setConfig({ ...getConfig(), coreExpenses: getConfig().coreExpenses.filter((l) => l.key !== 'food') });
  assert.deepEqual((await summary()).linked, {});
  const rows = (await call(`/api/records?month=${month}`)).body as { id: number; coreKey: string | null }[];
  assert.deepEqual(rows.filter((r) => r.id !== 2).map((r) => r.coreKey), [null, null]);
});

test('candidates: linked, suggested by merchant or label, others, fed', async () => {
  add(1, 'MARIA P', 'Fun', { at: '2000-01' });
  add(2, 'ΚΩΣΤΑΣ', 'Fun');
  await link(2, 'cleaner');
  add(3, 'maria p', 'Fun');
  add(4, 'καθαριστρια friday', 'Fun');
  add(5, 'CINEMA', 'Fun');
  add(6, 'market', 'Groceries');
  add(7, 'ATM', 'Cash withdrawal');
  add(8, 'to savings', 'Transfer');
  add(9, 'broker', 'Investing');
  add(10, 'cleaner twice', 'Fun', { dup: 1 });
  add(11, 'cleaner refund', 'Income', { type: 'Income' });
  add(12, 'κωστας', 'Fun');
  add(13, 'Cleaner', 'Fun', { source: 'import' });
  // history older than 13 months does not suggest; recent history does, whatever the month
  await link(1, 'cleaner');
  db.prepare("INSERT INTO cash_splits (record_id, decision) VALUES (7, 'split')").run();

  const ids = async (key: string) => {
    const { status, body } = await call(`/api/core-candidates?month=${month}&key=${key}`);
    assert.equal(status, 200);
    return Object.fromEntries(Object.entries(body as Record<string, { id: number }[]>).map(([k, rows]) => [k, rows.map((r) => r.id)]));
  };
  assert.deepEqual(await ids('cleaner'), { linked: [2], suggested: [12, 4], others: [6, 5, 3] });
  db.prepare('UPDATE records SET month=? WHERE id=1').run(month);
  assert.deepEqual(await ids('cleaner'), { linked: [2, 1], suggested: [12, 4, 3], others: [6, 5] });
  assert.deepEqual(await ids('food'), { linked: [], suggested: [], others: [12, 5, 4, 3], fed: [6] });

  assert.equal((await call(`/api/core-candidates?month=${month}&key=nope`)).status, 400);
  assert.equal((await call('/api/core-candidates?month=2026-13&key=cleaner')).status, 400);
});

test('deleting a record removes its link', async () => {
  add(1, 'MARIA', 'Fun', { source: 'manual' });
  await link(1, 'cleaner');
  assert.equal((await call('/api/records/1', 'DELETE')).status, 204);
  assert.deepEqual(links(), []);
});

test('sync deleting a record removes its link', async (t) => {
  process.env.DEMO = '0';
  setConfig({ ...getConfig(), currency: 'EUR', investing: { ...getConfig().investing, crypto: [], etfs: [] } });
  add(1, 'kept', 'Fun');
  add(2, 'removed', 'Fun');
  await link(1, 'cleaner');
  await link(2, 'cleaner');
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname === '127.0.0.1') return real(input);
    if (url.pathname.endsWith('/accounts')) return Response.json({ accounts: [] });
    if (url.pathname.endsWith('/categories')) return Response.json({ categories: [] });
    const deletion = !url.searchParams.has('updatedAt') && url.searchParams.getAll('recordDate').length === 1;
    return Response.json({ records: deletion ? [{ id: 'ext-1' }] : [] });
  });
  const { sync } = await import('./sync.ts');
  assert.equal((await sync()).deleted, 1);
  assert.deepEqual(links(), [{ id: 1, key: 'cleaner' }]);
});

test('a link follows to the bank record that replaces a phone payment', async () => {
  const { runPipeline } = await import('./pipeline.ts');
  add(1, 'MARIA', 'Fun', { cents: 3000 });
  db.prepare("UPDATE records SET payment_type='MOBILE_PAYMENT' WHERE id=1").run();
  await link(1, 'cleaner');
  add(2, 'MARIA SA', 'Fun', { cents: 3000 });
  db.prepare("UPDATE records SET payment_type='TRANSFER' WHERE id=2").run();
  runPipeline();
  assert.deepEqual(links(), [{ id: 2, key: 'cleaner' }]);
  runPipeline();
  assert.deepEqual(links(), [{ id: 2, key: 'cleaner' }]);
});
