import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { seedToConfig } from '../../shared/src/seed.ts';
import { athensDay } from '../../shared/src/month.ts';
import type { Database, Runtime, Statement } from './runtime.ts';

process.env.BUDGET_DB = ':memory:';

const { initializeSchema, db } = await import('./db.ts');
const { app } = await import('./main.ts');
const { memo, stored } = await import('./memo.ts');
const { runPipeline } = await import('./pipeline.ts');
const { beginSync, runSyncStep } = await import('./sync.ts');
const { withRuntime } = await import('./runtime.ts');

const DAY = 86_400_000;
const ago = (days: number): string => new Date(Date.now() - days * DAY).toISOString();
const today = athensDay();
const month = today.slice(0, 7);

/** A database object over `sqlite`; a new one has nothing in memory, like an object after eviction. */
const open = (sqlite: DatabaseSync): Database => ({
  prepare: (sql) => sqlite.prepare(sql) as Statement,
  exec: (sql) => sqlite.exec(sql),
  transaction: (fn) => {
    sqlite.exec('BEGIN');
    try {
      const result = fn();
      sqlite.exec('COMMIT');
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
});
const boot = (sqlite: DatabaseSync, cacheVersion: string | null = 'v1'): Runtime => ({ db: open(sqlite), env: {}, cacheVersion: cacheVersion ?? undefined });
const keys = (sqlite: DatabaseSync): string[] => (sqlite.prepare('SELECT key FROM read_cache ORDER BY key').all() as { key: string }[]).map((r) => r.key);

const seeded = (): DatabaseSync => {
  const seed = JSON.parse(readFileSync(new URL('../../config/seed-config.example.json', import.meta.url), 'utf8'));
  const config = seedToConfig(seed);
  config.currency = 'EUR';
  config.allocation.payrollAccount = 'Main';
  const sqlite = new DatabaseSync(':memory:');
  initializeSchema(open(sqlite), config);
  withRuntime({ db: open(sqlite), env: {} }, () => {
    const record = db.prepare(`INSERT INTO records (source, ext_id, account, category, amount_cents, type, payment_type, note, payee, date_utc, raw_json)
      VALUES ('api', ?, ?, ?, ?, ?, ?, ?, '', ?, '{}')`);
    let n = 0;
    const add = (account: string, category: string, cents: number, note: string, days: number, payment = 'TRANSFER') =>
      record.run(`r${n++}`, account, category, cents, cents > 0 ? 'Income' : 'Expenses', payment, note, ago(days));
    for (let m = 0; m < 14; m++) {
      add('Main', '', 200_000, 'PAYROLL', m * 30 + 20);
      add('Main', 'Groceries', -4_000 - m, 'LIDL', m * 30 + 2);
      add('Main', 'Bar, cafe', -900, 'CAFE ONE', m * 30 + 3);
      add('Main', 'Software, apps, games', m ? -1_200 : -2_400, 'STREAMBOX', m * 30 + 4);
      add('Main', 'Shopping', -15_000, 'BIG STORE', m * 30 + 6);
    }
    add('Main', '', -700, 'MYSTERY SHOP', 3);
    add('Main', '', -700, 'MYSTERY SHOP', 3, 'CASH');
    add('Main', '', -900, 'TWIN STORE', 4);
    add('Main', '', -900, 'TWIN STORE', 4);
    add('Main', '', -5_000, 'ATM 1', 5);
    add('Cash', '', -300, 'BAKERY', 1, 'CASH');
    const account = db.prepare("INSERT INTO accounts (id, name, balance_cents, currency, updated_at) VALUES (?, ?, ?, 'EUR', '')");
    account.run('a1', 'Main', 30_000);
    account.run('a2', 'Cash', 5_000);
    account.run('a3', 'Savings', 100_000);
    db.prepare("INSERT INTO sync_state (key, value) VALUES ('cash_count', ?)").run(JSON.stringify({ cents: 10_000, at: ago(10) }));
    runPipeline();
  });
  return sqlite;
};

const PATHS = [
  '/api/meta', '/api/summary', '/api/recurring', '/api/forecast', '/api/notices', '/api/payday', '/api/village',
  '/api/cash', '/api/accounts', '/api/unclassified', '/api/possible-duplicates', '/api/cash-topups', '/api/cash-splits',
  '/api/actuals', `/api/month-close/${month}`, `/api/records?month=${month}`, `/api/year/${month.slice(0, 4)}`, '/api/balances/history',
];

test('every screen matches an uncached read after each kind of write, in memory and after eviction', async (t) => {
  let runtime: Runtime;
  const server = createServer((req, res) => void withRuntime(runtime, () => app(req, res)));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = async (on: Runtime, method: string, path: string, body?: unknown): Promise<any> => {
    runtime = on;
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    assert.ok(res.ok, `${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
    return text && JSON.parse(text);
  };
  const screens = async (on: Runtime): Promise<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    for (const path of PATHS) out[path] = await call(on, 'GET', path);
    return out;
  };

  const sqlite = seeded();
  let live = boot(sqlite);
  const records = () => sqlite.prepare("SELECT id, note, grp FROM records ORDER BY date_utc DESC").all() as { id: number; note: string; grp: string }[];
  const find = (note: string) => records().find((r) => r.note === note)!.id;

  type Write = [string, () => Promise<unknown>];
  let manual = 0;
  const writes: Write[] = [
    ['record group change', () => call(live, 'PATCH', `/api/records/${find('MYSTERY SHOP')}`, { groupOverride: 'Health' })],
    ['record insert', async () => (manual = (await call(live, 'POST', '/api/records', { date: `${today}T00:01`, amount: 123, note: 'SOFA', account: 'Cash' })).id)],
    ['record delete', () => call(live, 'DELETE', `/api/records/${manual}`)],
    ['config save', async () => {
      const cfg = await call(live, 'GET', '/api/config');
      cfg.income.netSalaryPerMonth = 210_000;
      cfg.allocation.hiddenAccounts = ['Savings'];
      await call(live, 'PUT', '/api/config', cfg);
    }],
    ['core actuals', () => call(live, 'PUT', `/api/actuals/${month}`, { rent: 45_000 })],
    ['core link', () => call(live, 'PUT', `/api/records/${find('BIG STORE')}/core`, { key: 'phone' })],
    ['duplicate decision', async () => {
      const [pair] = await call(live, 'GET', '/api/possible-duplicates');
      await call(live, 'POST', '/api/possible-duplicates', { a: pair.a.id, b: pair.b.id, decision: 'dup' });
    }],
    ['dismissed notice', async () => {
      const [notice] = await call(live, 'GET', '/api/notices');
      await call(live, 'POST', '/api/notices/dismiss', { key: notice.key });
    }],
    ['cash count', () => call(live, 'PUT', '/api/cash/count', { cents: 7_700 })],
    ['month close', () => call(live, 'PUT', `/api/month-close/${month}`, { done: ['emergency'] })],
    ['account balance', async () => withRuntime(live, () => db.prepare("UPDATE accounts SET balance_cents=? WHERE name='Main'").run(999_900))],
    ['cash split decision', () => call(live, 'POST', `/api/cash-splits/${find('ATM 1')}/skip`)],
  ];

  await screens(live);
  let before = await screens(boot(sqlite, null));
  for (const [name, write] of writes) {
    await write();
    const truth = await screens(boot(sqlite, null));
    assert.notDeepEqual(truth, before, `${name} changes nothing, so it proves nothing`);
    // first after an eviction, while nothing has refilled the table since the write
    const evicted = boot(sqlite);
    assert.deepEqual(await screens(evicted), truth, `${name}: after eviction`);
    assert.deepEqual(await screens(live), truth, `${name}: in memory`);
    assert.deepEqual(await screens(boot(sqlite)), truth, `${name}: from the table`);
    before = truth;
    live = evicted; // the next write comes from an object that has not read anything itself
    await screens(live);
  }

  // the table really is what an evicted object answers from
  assert.ok(keys(sqlite).includes('spendSummary'));
  sqlite.prepare("UPDATE read_cache SET json='{}' WHERE key='spendSummary'").run();
  assert.deepEqual((await call(boot(sqlite), 'GET', '/api/summary')).spend, {});
});

test('kept results: versions, rollbacks, limits and failures', (t) => {
  const sqlite = seeded();
  let calls = 0;
  const read = (on: Runtime, key: string, value: () => unknown = () => ++calls) => withRuntime(on, () => stored(key, value));

  assert.equal(read(boot(sqlite, null), 'a'), 1);
  assert.deepEqual(keys(sqlite), [], 'no version, nothing kept');

  assert.equal(read(boot(sqlite), 'a'), 2);
  assert.equal(read(boot(sqlite), 'a'), 2, 'kept across eviction');
  assert.equal(read(boot(sqlite, 'v2'), 'a'), 3, 'newer code computes again');
  assert.deepEqual(keys(sqlite), ['@version', 'a']);

  const on = boot(sqlite, 'v2');
  const balance = () => (db.prepare("SELECT balance_cents AS c FROM accounts WHERE name='Main'").get() as { c: number }).c;
  withRuntime(on, () => {
    assert.throws(() => db.transaction(() => {
      db.prepare("UPDATE accounts SET balance_cents=1 WHERE name='Main'").run();
      assert.equal(stored('balance', balance), 1);
      throw new Error('undo');
    }));
    assert.equal(stored('balance', balance), 30_000, 'nothing left from the rolled back rows');
    // a rollback brings deleted cache rows back, and the next write must still remove them
    assert.throws(() => db.transaction(() => {
      db.prepare("UPDATE accounts SET balance_cents=2 WHERE name='Main'").run();
      throw new Error('undo');
    }));
    db.prepare("UPDATE accounts SET balance_cents=3 WHERE name='Main'").run();
  });
  assert.deepEqual(keys(sqlite), ['@version']);

  read(on, 'during', () => db.prepare("UPDATE accounts SET balance_cents=4 WHERE name='Main'").run().changes);
  read(on, 'long', () => 'x'.repeat(500_001));
  assert.deepEqual(keys(sqlite), ['@version'], 'neither a value overtaken by a write nor a long one is kept');

  const log = t.mock.method(console, 'error', () => {});
  sqlite.exec('DROP TABLE read_cache');
  assert.equal(read(on, 'gone', () => 'computed'), 'computed');
  withRuntime(on, () => db.prepare("UPDATE accounts SET balance_cents=5 WHERE name='Main'").run());
  assert.equal(read(boot(sqlite, 'v2'), 'gone', () => 'again'), 'again');
  assert.ok(log.mock.callCount() > 0);
  assert.ok(log.mock.calls.every((c) => String(c.arguments[0]).startsWith('read cache:')), 'no data in the log');
});

test('a sync with nothing new keeps what was cached', async (t) => {
  const sqlite = seeded();
  const on: Runtime = { ...boot(sqlite), env: { WALLET_API_TOKEN: 'fictional-test-token' } };
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === '127.0.0.1') return realFetch(input, init);
    if (url.pathname.endsWith('/accounts')) return Response.json({ accounts: [{ id: 'a1', name: 'Main', currencyCode: 'EUR', balance: { currentBalance: 300 } }] });
    if (url.pathname.endsWith('/categories')) return Response.json({ categories: [{ id: 'c1', name: 'Groceries', group: { name: 'Food' } }] });
    // the deletion pass lists every remote record; all of ours still exist
    const local = sqlite.prepare("SELECT ext_id AS id FROM records WHERE source='api'").all();
    return Response.json({ records: url.searchParams.has('convertTo') ? [] : local });
  });
  const run = () => withRuntime(on, async () => {
    beginSync();
    let job;
    do job = await runSyncStep({ maxRequests: 50 }); while (job.status === 'running');
    assert.equal(job.status, 'succeeded', String(job.error));
  });

  await run();
  let calls = 0;
  const marks = () => withRuntime(on, () => [memo('m', () => ++calls), stored('s', () => ++calls)]);
  const first = marks();
  await run();
  assert.deepEqual(marks(), first);
  assert.ok(keys(sqlite).includes('s'));
});
