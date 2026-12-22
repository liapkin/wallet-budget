import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { seedToConfig } from '../../shared/src/seed.ts';
import type { Database, Runtime, Statement } from './runtime.ts';

process.env.BUDGET_DB = ':memory:';
process.env.DEMO = '1';

test('memo caches, db writes invalidate, cap evicts, day key changes', async () => {
  const { memo, bumpVersion } = await import('./memo.ts');
  const { db } = await import('./db.ts');
  let n = 0;
  const f = () => ++n;
  assert.equal(memo('a', f), 1);
  assert.equal(memo('a', f), 1);
  db.prepare("INSERT INTO month_close (month, json) VALUES ('2026-01', '[]')").run();
  assert.equal(memo('a', f), 2);
  db.prepare("UPDATE month_close SET json='x' WHERE month='1999-01'").run();
  db.transaction(() => 0);
  db.prepare('SELECT 1').get();
  assert.equal(memo('a', f), 2, 'reads, empty writes and empty transactions do not invalidate');
  db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('k', '1')").run();
  db.prepare("INSERT OR IGNORE INTO habit_log (day, habit) VALUES ('2026-01-01', 'h')").run();
  db.prepare("INSERT OR REPLACE INTO push_subscriptions (endpoint, json) VALUES ('e', '{}')").run();
  db.prepare("DELETE FROM sync_state WHERE key='k'").run();
  assert.equal(memo('a', f), 2, 'no cached value reads these tables');
  db.exec('SELECT 1');
  assert.equal(memo('a', f), 3);
  assert.throws(() => db.transaction(() => { throw new Error('no'); }));
  assert.equal(memo('a', f), 4);
  assert.throws(() => db.prepare("INSERT INTO month_close (month, json) VALUES ('2026-01', '[]')").run());
  assert.equal(memo('a', f), 5, 'a failed write invalidates');

  bumpVersion();
  let calls = 0;
  for (let i = 0; i < 70; i++) memo(`k${i}`, () => ++calls);
  memo('k69', () => ++calls);
  assert.equal(calls, 70);
  memo('k0', () => ++calls); // evicted
  assert.equal(calls, 71);

  let day = '2026-01-01';
  const timed = () => memo(`t:${day}`, () => ++calls);
  const first = timed();
  assert.equal(timed(), first);
  day = '2026-01-02';
  assert.notEqual(timed(), first);
});

test('indexes serve month list, deletions scan and unclassified queries', async () => {
  const { db } = await import('./db.ts');
  const ins = db.prepare(`INSERT INTO records (source, ext_id, account, category, amount_cents, type, payment_type, note, payee, date_utc, raw_json, grp, month)
    VALUES ('api', ?, 'A', 'c', -100, 'Expenses', 'CASH', '', '', ?, '{}', ?, ?)`);
  for (let i = 0; i < 200; i++) ins.run(`e${i}`, `2026-0${1 + (i % 9)}-05T10:00:00Z`, i % 5 ? 'Food' : 'Other', `2026-0${1 + (i % 9)}`);
  const plan = (sql: string, ...a: unknown[]) =>
    (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...a) as { detail: string }[]).map((r) => r.detail).join('\n');
  const q = [
    "SELECT * FROM records WHERE source IN ('api','manual') AND month=? ORDER BY date_utc DESC, id DESC",
    "SELECT ext_id FROM records WHERE source='api' AND date_utc >= ?",
    "SELECT * FROM records WHERE grp='Other'",
  ];
  const arg = ['2026-03', '2026-02-01', undefined];
  q.forEach((sql, i) => assert.doesNotMatch(plan(sql, ...(arg[i] ? [arg[i]] : [])), /SCAN records\b(?! USING)/, sql));
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM records WHERE grp='Other'").get() as { n: number }).n, 40);
});

test('two databases never see each other\'s cached values', async () => {
  const { memo } = await import('./memo.ts');
  const { initializeSchema, db } = await import('./db.ts');
  const { spendSummary } = await import('./pipeline.ts');
  const { withRuntime } = await import('./runtime.ts');
  const make = (cents: number): Runtime => {
    const sqlite = new DatabaseSync(':memory:');
    const database: Database = { prepare: (sql) => sqlite.prepare(sql) as Statement, exec: (sql) => sqlite.exec(sql), transaction: (fn) => fn() };
    initializeSchema(database, seedToConfig(JSON.parse(readFileSync(new URL('../../config/seed-config.example.json', import.meta.url), 'utf8'))));
    sqlite.prepare(`INSERT INTO records (source, type, grp, month, amount_cents) VALUES ('api', 'Expenses', 'Groceries', '2026-01', ?)`).run(cents);
    return { db: database, env: {} };
  };
  const a = make(-100), b = make(-200);
  const spent = (r: Runtime) => withRuntime(r, () => spendSummary()['2026-01'].Groceries.cents);
  const own = (r: Runtime, value: string) => withRuntime(r, () => memo('same-key', () => value));
  assert.equal(own(a, 'a'), 'a');
  assert.equal(own(b, 'b'), 'b');
  const first = [spent(a), spent(b)];
  assert.notEqual(first[0], first[1]);
  assert.deepEqual([spent(b), spent(a)], [first[1], first[0]]);
  withRuntime(a, () => db.prepare('UPDATE records SET amount_cents=-300').run());
  assert.equal(own(b, 'stale'), 'b', 'a write in one database keeps the other cache');
  assert.equal(spent(b), first[1]);
  assert.notEqual(spent(a), first[0]);
  assert.equal(own(a, 'again'), 'again');
});
