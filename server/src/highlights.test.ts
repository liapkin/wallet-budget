import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.BUDGET_DB = ':memory:';
const { db, getConfig, setConfig } = await import('./db.ts');
const { app } = await import('./main.ts');

test('highlights: counted spending only; what a core line pays is not a one-off', async () => {
  const cfg = getConfig();
  const [fun] = cfg.allocation.funGroups;
  setConfig({ ...cfg, allocation: { ...cfg.allocation, oneOffFrom: 30_000, coveredByCoreGroups: ['Health'] }, coreExpenses: [{ key: 'home', label: 'Home', plan: 1, source: 'wallet:Housing', standing: true, inPlan: true }] });
  const add = (id: number, grp: string, cents: number, note: string, dup = 0) =>
    db.prepare("INSERT INTO records (id, source, amount_cents, type, note, date_utc, grp, month, is_dup) VALUES (?, 'api', ?, 'Expenses', ?, '2025-03-10T10:00:00Z', ?, '2025-03', ?)").run(id, -cents, note, grp, dup);
  add(1, 'Housing', 50_000, 'Rent');
  add(2, fun!, 40_000, 'Bike');
  add(5, 'Health', 60_000, 'Dentist');
  add(3, fun!, 40_000, 'Bike copy', 1);
  add(4, cfg.wallet.excludedGroups[0]!, 70_000, 'Savings');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/year/`;
  try {
    const h = await (await fetch(`${url}2025/highlights`)).json();
    assert.deepEqual(h.big, { cents: 40_000, count: 1, top: [{ name: 'Bike', day: '2025-03-10', cents: 40_000 }] });
    assert.equal(h.quiet.days, 296);
    assert.equal((await fetch(`${url}x/highlights`)).status, 400);
  } finally {
    server.close();
  }
});
