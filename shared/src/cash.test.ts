import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPocket, pocket } from './cash.ts';

const rec = (dateUtc: string, amountCents: number, over = {}) => ({ account: 'Cash', isDup: false, paymentType: 'CASH', dateUtc, amountCents, ...over });
const count = { cents: 5000, at: '2026-12-10T12:00:00.000Z' };

test('no count, no pocket', () => assert.equal(pocket({ count: null, records: [rec('2026-12-11T00:00:00Z', -100)] }), null));

test('the count plus what came after it', () => {
  const records = [rec('2026-12-10T12:00:01Z', -700), rec('2026-12-12T00:00:00Z', 2000)];
  assert.equal(pocket({ count, records }), 6300);
});

test('records at or before the count change nothing', () => {
  assert.equal(pocket({ count, records: [rec('2026-12-10T12:00:00Z', -700), rec('2026-12-01T00:00:00Z', 900)] }), 5000);
});

test('other accounts, duplicates and phone payments are not pocket money', () => {
  const after = '2026-12-11T00:00:00Z';
  const records = [rec(after, -100, { account: 'Bank' }), rec(after, -100, { isDup: true }), rec(after, -100, { paymentType: 'MOBILE_PAYMENT' })];
  assert.equal(pocket({ count, records }), 5000);
  assert.deepEqual(records.map(isPocket), [false, false, false]);
});

test('what the app wrote to Cash counts, whatever payment type Wallet gives it', () => {
  const r = { account: 'Cash', isDup: false, paymentType: 'MOBILE_PAYMENT' };
  assert.equal(isPocket({ ...r, createdInApp: true }), true);
  assert.equal(isPocket({ ...r, createdInApp: 0 }), false);
  assert.equal(isPocket({ ...r, createdInApp: true, isDup: true }), false);
  assert.equal(isPocket({ ...r, createdInApp: true, account: 'Bank' }), false);
});
