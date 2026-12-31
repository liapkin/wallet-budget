import { test } from 'node:test';
import assert from 'node:assert/strict';
import { athensDay } from '../../shared/src/month.ts';

process.env.BUDGET_DB = ':memory:';
const { db } = await import('./db.ts');
const { app } = await import('./main.ts');

test('recurring route: monthly spend only, no payee', async () => {
  const insert = db.prepare("INSERT INTO records (source, amount_cents, type, note, payee, date_utc, is_dup, grp, month) VALUES ('api', ?, 'Expenses', ?, 'SECRET PAYEE', ?, ?, ?, ?)");
  const add = (daysAgo: number, cents: number, note: string, grp = 'Fun', dup = 0) => {
    const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    insert.run(-cents, note, date, dup, grp, athensDay(date).slice(0, 7));
  };
  for (const daysAgo of [90, 60, 30]) {
    add(daysAgo, 1799, 'STREAMING SERVICE');
    add(daysAgo, 5000, 'DUPLICATE ONLY', 'Fun', 1);
    add(daysAgo, 5000, 'OWN ACCOUNT', 'Transfer');
  }
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const text = await (await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/recurring`)).text();
    assert.doesNotMatch(text, /payee|SECRET/i);
    const { items, totalCents } = JSON.parse(text);
    assert.deepEqual(items.map((i: { merchant: string; count: number }) => [i.merchant, i.count]), [['streaming service', 3]]);
    assert.equal(totalCents, 1799);
    const { endedKey } = await import('../../shared/src/recurring.ts');
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
    const count = async () => (await (await fetch(`${url}/recurring`)).json()).items.length;
    await fetch(`${url}/notices/dismiss`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: endedKey(items[0]) }) });
    assert.equal(await count(), 0, 'ended');
    add(0, 1799, 'STREAMING SERVICE');
    assert.equal(await count(), 1, 'a new payment brings it back');
  } finally {
    server.close();
  }
});
