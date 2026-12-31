import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.BUDGET_DB = ':memory:';
const { db, getConfig } = await import('./db.ts');
const { app } = await import('./main.ts');
const { athensDay } = await import('../../shared/src/month.ts');
const { firstMonday } = await import('../../shared/src/challenge.ts');

test('challenge route: null, then the weeks of the group without duplicates; bad settings are refused', async () => {
  const group = getConfig().allocation.funGroups[0]!;
  const add = (id: number, grp: string, dup = 0) => db.prepare("INSERT INTO records (id, source, amount_cents, type, note, date_utc, grp, month, is_dup, group_override) VALUES (?, 'api', -900, 'Expenses', 'x', ?, ?, ?, ?, ?)")
    .run(id, new Date().toISOString(), grp, athensDay().slice(0, 7), dup, grp);
  add(1, group);
  add(2, 'Rent');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const save = async (challenge: unknown) => (await fetch(`${url}/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...getConfig(), challenge }) })).status;
  const get = async () => (await fetch(`${url}/challenge`)).json();
  try {
    assert.equal(await get(), null);
    const next = firstMonday(athensDay());
    const monday = next === athensDay() ? next : new Date(Date.parse(next) - 7 * 86_400_000).toISOString().slice(0, 10);
    assert.equal(await save({ group, since: monday }), 200);
    const c = await get();
    assert.deepEqual([c.group, c.weeks.length, c.weeks[0].count, c.weeks[0].cents], [group, 1, 1, 900]);
    for (const bad of [null, { group: 'Nope', since: monday }, { group, since: '2026-01-06' }, { group, since: 'x' }]) assert.equal(await save(bad), 400);
  } finally {
    server.close();
  }
});
