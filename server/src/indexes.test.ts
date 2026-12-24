import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DEMO = '1';
process.env.BUDGET_DB = ':memory:';

test('the ATM lookup never reads the whole records table', async () => {
  const { db } = await import('./db.ts');
  const { UNPAIRED_ATM } = await import('./sync.ts');
  const plan = (db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM records WHERE ${UNPAIRED_ATM}`).all() as { detail: string }[]).map((r) => r.detail);
  assert.ok(plan.some((d) => d.includes('records_mirror')), plan.join('; '));
  assert.ok(!plan.some((d) => /^SCAN records$/.test(d)), plan.join('; '));
});
