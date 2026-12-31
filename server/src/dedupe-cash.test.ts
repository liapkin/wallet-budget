import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.BUDGET_DB = ':memory:';
const { db, getConfig, setConfig } = await import('./db.ts');
const { runPipeline } = await import('./pipeline.ts');

test('a cash payment is not a copy of an ATM withdrawal of the same amount, but another record of the withdrawal is', () => {
  const cfg = getConfig();
  setConfig({ ...cfg, wallet: { ...cfg.wallet, excludedGroups: [...new Set([...cfg.wallet.excludedGroups, 'Cash withdrawal'])], merchantKeywords: [{ keyword: 'ATM', group: 'Cash withdrawal' }] } });
  const insert = db.prepare("INSERT INTO records (id, source, account, category, amount_cents, type, payment_type, note, date_utc) VALUES (?, 'api', ?, 'x', ?, 'Expenses', ?, ?, ?)");
  insert.run(1, 'Cash', -7000, 'MOBILE_PAYMENT', 'Building fees', '2026-03-02T10:00:00Z');
  insert.run(2, 'Bank', -7000, 'TRANSFER', 'ATM 123', '2026-03-05T00:00:00Z');
  insert.run(3, 'Bank', -3000, 'MOBILE_PAYMENT', 'ATM', '2026-04-02T10:00:00Z');
  insert.run(4, 'Bank', -3000, 'TRANSFER', 'ATM 123', '2026-04-03T00:00:00Z');
  insert.run(5, 'Bank', -2000, 'MOBILE_PAYMENT', 'Book shop', '2026-05-02T10:00:00Z');
  insert.run(6, 'Bank', -2000, 'TRANSFER', 'BS LTD', '2026-05-03T00:00:00Z');
  runPipeline();
  const dups = db.prepare('SELECT id, dup_of AS dupOf FROM records WHERE is_dup=1 ORDER BY id').all().map((r: any) => [r.id, r.dupOf]);
  assert.deepEqual(dups, [[3, 4], [5, 6]]);
});

test('a group picked on a phone record stays when the bank record replaces it, unless that one has its own', () => {
  db.prepare("UPDATE records SET group_override='Rent' WHERE id=5").run();
  runPipeline();
  assert.equal(db.prepare('SELECT grp FROM records WHERE id=6').get()!.grp, 'Rent');
  db.prepare("UPDATE records SET group_override='Groceries' WHERE id=6").run();
  runPipeline();
  assert.equal(db.prepare('SELECT grp FROM records WHERE id=6').get()!.grp, 'Groceries');
});
