import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';

process.env.BUDGET_DB = ':memory:';
const { db } = await import('./db.ts');
const { app } = await import('./main.ts');
const { runPipeline } = await import('./pipeline.ts');

const ago = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();
const add = db.prepare(
  "INSERT INTO records (id, source, ext_id, account, category, amount_cents, type, payment_type, note, payee, date_utc) VALUES (?, 'api', ?, 'Main', '', ?, 'Expenses', ?, ?, 'secret payee', ?)",
);
const pairOf = (amount: number, phone: number, bank: number, phoneNote: string, bankNote: string, days: number) => {
  add.run(phone, `e${phone}`, amount, 'MOBILE_PAYMENT', phoneNote, ago(days));
  add.run(bank, `e${bank}`, amount, 'TRANSFER', bankNote, ago(days - 1));
};

test('a hidden pair whose names differ is offered until it is answered', async (t) => {
  pairOf(-1000, 1, 2, 'bakery', 'pharmacy', 20);
  pairOf(-2000, 3, 4, 'kiosk', 'butcher', 30);
  pairOf(-3000, 5, 6, 'florist', 'FLORIST 12', 40); // names alike: hidden without asking
  pairOf(-4000, 7, 8, '', 'garage', 50); // nothing to compare
  db.prepare("INSERT INTO core_links (record_id, key) VALUES (3, 'phone')").run();
  runPipeline();

  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/possible-duplicates`;
  const offered = async () => ((await (await fetch(url)).json()) as { a: any; b: any; hidden?: true }[]);
  const ids = async () => (await offered()).map((p) => [p.a.id, p.b.id, p.hidden ?? false]).sort((x, y) => Number(x[0]) - Number(y[0]));
  const decide = async (a: number, b: number, decision: string) =>
    assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ a, b, decision }) })).status, 204);
  const hidden = () => db.prepare('SELECT id, dup_of AS o FROM records WHERE is_dup=1 ORDER BY id').all().map((r: any) => [r.id, r.o]);
  const links = () => db.prepare('SELECT record_id AS id FROM core_links').all().map((r: any) => r.id);

  assert.deepEqual(hidden(), [[1, 2], [3, 4], [5, 6], [7, 8]]);
  assert.deepEqual(await ids(), [[1, 2, true], [3, 4, true]]);
  assert.ok(!JSON.stringify(await offered()).includes('secret'));
  assert.deepEqual(links(), [4]);

  await decide(1, 2, 'dup');
  assert.deepEqual(hidden(), [[1, 2], [3, 4], [5, 6], [7, 8]]);
  assert.deepEqual(await ids(), [[3, 4, true]]);

  await decide(3, 4, 'not');
  assert.deepEqual(hidden(), [[1, 2], [5, 6], [7, 8]]);
  assert.deepEqual(await ids(), []);
  assert.deepEqual(links(), [4]); // the link stays on the record it moved to
});
