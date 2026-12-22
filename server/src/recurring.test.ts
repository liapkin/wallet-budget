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
  for (const daysAgo of [70, 40, 10]) {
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
  } finally {
    server.close();
  }
});
