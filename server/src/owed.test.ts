import { test } from 'node:test';
import assert from 'node:assert/strict';
import { owedConfigError } from './owed-config.ts';

process.env.BUDGET_DB = ':memory:';
const { db, getConfig } = await import('./db.ts');
const { app } = await import('./main.ts');

const debt = { id: 'a', person: 'Nikos', cents: 10_000, side: 'them', since: '2026-05-01' };

test('owed config is checked', () => {
  for (const ok of [undefined, [], [debt, { ...debt, id: 'b', side: 'me', income: true }]]) assert.equal(owedConfigError(ok), undefined);
  for (const no of [{}, [null], [debt, debt], [{ ...debt, person: 'N K' }], [{ ...debt, cents: 0.5 }], [{ ...debt, side: 'x' }], [{ ...debt, since: '2026-02-30' }], [{ ...debt, income: 1 }]]) assert.ok(owedConfigError(no));
});

test('a repayment leaves income unless the debt says otherwise, and an own choice wins', async () => {
  const insert = db.prepare("INSERT INTO records (id, source, amount_cents, type, note, payee, date_utc, category, group_override) VALUES (?, 'api', ?, ?, ?, 'SECRET PAYEE', '2026-06-01T10:00:00Z', 'x', ?)");
  insert.run(1, 4000, 'Income', 'IRIS NIKOS', null);
  insert.run(2, 1000, 'Income', 'NIKOS', 'Income');
  insert.run(3, 500, 'Income', 'MARIA', null);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const save = async (owed: unknown) => (await fetch(`${url}/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...getConfig(), owed }) })).status;
  const groups = () => (db.prepare('SELECT grp FROM records ORDER BY id').all() as { grp: string }[]).map((r) => r.grp);
  try {
    assert.equal(await save([debt]), 200);
    assert.deepEqual(groups(), ['Transfer', 'Income', 'Income']);
    const text = await (await fetch(`${url}/owed`)).text();
    assert.doesNotMatch(text, /payee|SECRET/i);
    const [status] = JSON.parse(text);
    assert.deepEqual([status.leftCents, status.payments.length], [5000, 2]);
    assert.equal(await save([{ ...debt, income: true }]), 200);
    assert.deepEqual(groups(), ['Income', 'Income', 'Income']);
    assert.equal(await save([{ ...debt, cents: -1 }]), 400);
  } finally {
    server.close();
  }
});
