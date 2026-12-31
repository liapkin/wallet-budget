import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.BUDGET_DB = ':memory:';
const { db } = await import('./db.ts');
const { app, questionFacts } = await import('./main.ts');
const { runPipeline } = await import('./pipeline.ts');

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const add = (id: number, at: string, over: string | null = null, type = 'MOBILE_PAYMENT', cents = -2000 - id) =>
  db.prepare("INSERT INTO records (id, source, account, category, amount_cents, type, payment_type, note, date_utc, group_override) VALUES (?, 'api', 'Main', 'x', ?, 'Expenses', ?, 'Corner Place', ?, ?)")
    .run(id, cents, type, at, over);

test('a mixed shop is asked about; an answer needs the same payment, and is not asked for again on the bank record', async () => {
  add(1, day(50), 'Groceries');
  add(2, day(40), 'Shopping');
  add(3, day(30), 'Groceries');
  add(4, day(20), 'Shopping');
  const at = day(3);
  add(5, at, null, 'MOBILE_PAYMENT', -9900);
  runPipeline();
  const [q] = questionFacts();
  assert.deepEqual([q?.id, q?.at, [...q!.groups].sort()], [5, at, ['Groceries', 'Shopping']]);

  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const answer = async (body: object) =>
    (await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/records/bulk-group`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
  const own = (id: number) => db.prepare('SELECT group_override AS g FROM records WHERE id=?').get(id)?.g;
  try {
    assert.equal(await answer({ ids: [5], group: 'Shopping', at: day(9) }), 404);
    assert.equal(await answer({ ids: [99], group: 'Shopping', at }), 404);
    assert.equal(own(5), null);
    assert.equal(await answer({ ids: [5], group: 'Shopping', at }), 204);
    assert.equal(own(5), 'Shopping');
  } finally {
    server.close();
  }

  add(6, day(2), null, 'TRANSFER', -9900);
  runPipeline();
  assert.deepEqual({ ...db.prepare('SELECT grp, is_dup AS d FROM records WHERE id=6').get() }, { grp: 'Shopping', d: 0 });
  assert.deepEqual(questionFacts(), []);
});
