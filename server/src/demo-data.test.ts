import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { initializeSchema } from './db.ts';
import { seedDemo } from './demo-data.ts';
import { owedStatus, type OwedRow } from '../../shared/src/owed.ts';
import { withRuntime, type Database, type Statement } from './runtime.ts';

const example = JSON.parse(readFileSync(new URL('../../config/seed-config.example.json', import.meta.url), 'utf8'));

test('seedDemo refuses a non-demo runtime before touching the database', () => {
  let touched = 0;
  const trap = () => { touched++; throw new Error('touched'); };
  const db = { prepare: trap, exec: trap, transaction: trap } as unknown as Database;
  for (const env of [{}, { DEMO: '0' }, { HOSTED: '1' }]) assert.throws(() => withRuntime({ db, env }, () => seedDemo(example)), /demo mode only/);
  assert.equal(touched, 0);
});

test('seedDemo replaces whatever was there, the same way every time', () => {
  const sqlite = new DatabaseSync(':memory:');
  const database: Database = {
    prepare: (sql) => sqlite.prepare(sql) as Statement,
    exec: (sql) => sqlite.exec(sql),
    transaction: (fn) => {
      sqlite.exec('SAVEPOINT s');
      const result = fn();
      sqlite.exec('RELEASE s');
      return result;
    },
  };
  initializeSchema(database);
  const dump = () => JSON.stringify([
    sqlite.prepare('SELECT * FROM records ORDER BY id').all(),
    sqlite.prepare('SELECT * FROM core_actuals ORDER BY month, key').all(),
    sqlite.prepare('SELECT json FROM config').get(),
  ]);
  const seed = () => withRuntime({ db: database, env: { DEMO: '1' } }, () => seedDemo(example));
  seed();
  const first = dump();
  assert.ok((sqlite.prepare('SELECT COUNT(*) AS n FROM records').get() as { n: number }).n > 500);
  const cfg = JSON.parse((sqlite.prepare('SELECT json FROM config').get() as { json: string }).json);
  assert.equal(cfg.challenge.group, 'Takeout');
  const rows = sqlite.prepare('SELECT id, note, amount_cents AS amountCents, type, date_utc AS dateUtc FROM records WHERE is_dup=0').all() as unknown as OwedRow[];
  const owed = owedStatus(cfg.owed, rows);
  assert.ok(owed.some((o) => o.payments.length > 0 && o.leftCents > 0), 'one debt is partly paid back');
  sqlite.exec("INSERT INTO habit_log VALUES ('2026-01-01', 'x'); UPDATE records SET note='edited by a guest'");
  seed();
  assert.equal(dump(), first);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM habit_log').get() as { n: number }).n, 0);
});
