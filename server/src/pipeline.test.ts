import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatementSync } from 'node:sqlite';

process.env.BUDGET_DB = ':memory:';
const { db } = await import('./db.ts');
const { runPipeline } = await import('./pipeline.ts');

const ins = db.prepare(
  "INSERT INTO records (id, source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc) VALUES (?, 'api', ?, ?, 'x', -1000, 'Expenses', ?, 'n', ?)",
);
const state = () => db.prepare('SELECT id, is_dup AS d, dup_of AS o FROM records ORDER BY id').all().map((r: any) => [r.id, r.d, r.o]);

test('confirmed dup pair keeps the TRANSFER record, else the later one; "not" changes nothing', () => {
  ins.run(1, 'e1', 'A', 'CASH', '2026-03-01T10:00:00Z');
  ins.run(2, 'e2', 'B', 'TRANSFER', '2026-03-01T09:00:00Z');
  ins.run(3, 'e3', 'A', 'CASH', '2026-03-02T10:00:00Z');
  ins.run(4, 'e4', 'B', 'CASH', '2026-03-03T10:00:00Z');
  runPipeline();
  assert.deepEqual(state(), [[1, 0, null], [2, 0, null], [3, 0, null], [4, 0, null]]);

  db.prepare("INSERT INTO dup_decisions VALUES (1, 2, 'dup'), (3, 4, 'dup')").run();
  runPipeline();
  assert.deepEqual(state(), [[1, 1, 2], [2, 0, null], [3, 1, 4], [4, 0, null]]);

  db.exec("UPDATE dup_decisions SET decision='not'");
  runPipeline();
  assert.deepEqual(state(), [[1, 0, null], [2, 0, null], [3, 0, null], [4, 0, null]]);
});

test('a merchant filed three times the same way teaches later records', () => {
  const add = db.prepare(
    "INSERT INTO records (id, source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc) VALUES (?, 'api', ?, 'A', ?, -700, 'Expenses', 'CASH', 'Corner Pharmacy', ?)",
  );
  ['Fuel', 'Fuel', 'Fuel', 'x'].forEach((category, i) => add.run(20 + i, `l${i}`, category, `2026-05-0${i + 1}T10:00:00Z`));
  runPipeline();
  const groups = db.prepare('SELECT grp FROM records WHERE id>=20 ORDER BY id').all().map((r: any) => r.grp);
  assert.deepEqual(groups, ['Fuel', 'Fuel', 'Fuel', 'Fuel']);
  db.exec('DELETE FROM records WHERE id>=20');
});

test('pipeline updates only rows whose derived values changed', () => {
  db.exec('CREATE TEMP TABLE pipeline_updates (id INTEGER)');
  db.exec('CREATE TEMP TRIGGER count_pipeline_updates AFTER UPDATE OF is_dup, dup_of, grp, month ON records BEGIN INSERT INTO pipeline_updates VALUES (new.id); END');
  runPipeline();
  db.exec('DELETE FROM pipeline_updates');

  runPipeline();

  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM pipeline_updates').get() as { n: number }).n, 0);
});

const add = db.prepare(
  "INSERT INTO records (id, source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc) VALUES (?, 'api', ?, 'A', 'x', ?, 'Expenses', ?, ?, ?)",
);
const only = (...ids: number[]) => state().filter(([id]) => ids.includes(id as number));

test('a pair marked "not" is no longer matched', () => {
  add.run(10, 'e10', -2000, 'MOBILE_PAYMENT', 'bakery', '2026-04-01T10:00:00Z');
  add.run(11, 'e11', -2000, 'TRANSFER', 'pharmacy', '2026-04-02T10:00:00Z');
  runPipeline();
  assert.deepEqual(only(10, 11), [[10, 1, 11], [11, 0, null]]);
  db.prepare("INSERT INTO dup_decisions VALUES (10, 11, 'not')").run();
  runPipeline();
  assert.deepEqual(only(10, 11), [[10, 0, null], [11, 0, null]]);
});

test('a transfer confirmed for one record absorbs no other', () => {
  add.run(20, 'e20', -3000, 'MOBILE_PAYMENT', 'bakery', '2026-05-01T10:00:00Z');
  add.run(21, 'e21', -3000, 'TRANSFER', 'BAKERY', '2026-05-02T10:00:00Z');
  add.run(22, 'e22', -3000, 'MOBILE_PAYMENT', 'kiosk', '2026-05-01T12:00:00Z');
  db.prepare("INSERT INTO dup_decisions VALUES (21, 22, 'dup')").run();
  runPipeline();
  assert.deepEqual(only(20, 21, 22), [[20, 0, null], [21, 0, null], [22, 1, 21]]);
});

test('unchanged rows cost no statement', (t) => {
  runPipeline();
  const run = StatementSync.prototype.run;
  let updates = 0;
  t.mock.method(StatementSync.prototype, 'run', function (this: StatementSync, ...args: any[]) {
    if (this.sourceSQL.startsWith('UPDATE records')) updates++;
    return Reflect.apply(run, this, args);
  });
  runPipeline();
  assert.equal(updates, 0);
});
