import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alike, dedupe, doubtful } from './dedupe.ts';
import type { Rec } from './types.ts';

const rec = (id: number, paymentType: string, dateUtc: string, amountCents = -1000): Rec => ({
  id, source: 'import', account: 'a', category: 'c', amountCents, type: 'Expenses', paymentType, note: '', dateUtc, groupOverride: null,
});
const M = '2026-08-10T12:00:00Z';

test('window edges are inclusive, keeps transfer', () => {
  assert.deepEqual([...dedupe([rec(1, 'MOBILE_PAYMENT', M), rec(2, 'TRANSFER', '2026-08-09T12:00:00Z')])], [[1, 2]]);
  assert.deepEqual([...dedupe([rec(1, 'MOBILE_PAYMENT', M), rec(2, 'TRANSFER', '2026-08-17T12:00:00Z')])], [[1, 2]]);
});

test('outside window or different amount is not a duplicate', () => {
  assert.equal(dedupe([rec(1, 'MOBILE_PAYMENT', M), rec(2, 'TRANSFER', '2026-08-09T11:59:59Z')]).size, 0);
  assert.equal(dedupe([rec(1, 'MOBILE_PAYMENT', M), rec(2, 'TRANSFER', '2026-08-17T12:00:01Z')]).size, 0);
  assert.equal(dedupe([rec(1, 'MOBILE_PAYMENT', M), rec(2, 'TRANSFER', M, -999)]).size, 0);
});

test('each transfer absorbs one mobile payment', () => {
  const d = dedupe([rec(1, 'MOBILE_PAYMENT', M), rec(2, 'MOBILE_PAYMENT', '2026-08-11T12:00:00Z'), rec(3, 'TRANSFER', '2026-08-12T12:00:00Z')]);
  assert.deepEqual([...d], [[1, 3]]);
});

const named = (id: number, paymentType: string, dateUtc: string, note: string): Rec => ({ ...rec(id, paymentType, dateUtc), note });

test('alike: a shared or prefixing word of 3+ letters or digits, ignoring case, accents, noise and Greek lookalikes', () => {
  assert.ok(alike('Corner Bakery', 'POS 1234 CORNER BAKERY ATHENS'));
  assert.ok(alike('super', 'SUPERMARKET 12'));
  assert.ok(alike('Καφέ', 'ΚΑΦΕ ΑΘΗΝΑ'));
  assert.ok(alike('MARKET', 'ΜARKET')); // Greek capital Mu
  assert.ok(alike('kiosk 402', 'TID 402'));
  assert.ok(!alike('card payment visa', 'card payment visa'));
  assert.ok(!alike('ab store', 'ab shop'));
  assert.ok(!alike('bakery', 'pharmacy'));
});

test('doubtful only when both notes have words and none match', () => {
  assert.ok(doubtful('bakery', 'pharmacy'));
  assert.ok(!doubtful('bakery', 'BAKERY 2'));
  assert.ok(!doubtful('', 'pharmacy'));
  assert.ok(!doubtful('bakery', 'POS 12'));
});

test('a name match wins over an earlier or nearer stranger', () => {
  const recs = [named(1, 'MOBILE_PAYMENT', M, 'bakery'), named(2, 'TRANSFER', M, 'pharmacy'), named(3, 'TRANSFER', '2026-08-14T12:00:00Z', 'BAKERY')];
  assert.deepEqual([...dedupe(recs)], [[1, 3]]);
});

test('name matches are taken before the rest, whoever is earlier', () => {
  const recs = [
    named(1, 'MOBILE_PAYMENT', '2026-08-09T12:00:00Z', 'pharmacy'),
    named(2, 'MOBILE_PAYMENT', M, 'bakery'),
    named(3, 'TRANSFER', '2026-08-11T12:00:00Z', 'BAKERY'),
  ];
  assert.deepEqual([...dedupe(recs)], [[2, 3]]);
});

test('unrelated names still match when nothing better exists', () => {
  assert.deepEqual([...dedupe([named(1, 'MOBILE_PAYMENT', M, 'bakery'), named(2, 'TRANSFER', M, 'pharmacy')])], [[1, 2]]);
});

test('takes the nearest transfer in time, the earlier one on a tie', () => {
  const m = rec(1, 'MOBILE_PAYMENT', M);
  assert.deepEqual([...dedupe([m, rec(2, 'TRANSFER', '2026-08-15T12:00:00Z'), rec(3, 'TRANSFER', '2026-08-11T12:00:00Z')])], [[1, 3]]);
  assert.deepEqual([...dedupe([m, rec(2, 'TRANSFER', '2026-08-11T12:00:00Z'), rec(3, 'TRANSFER', '2026-08-09T12:00:00Z')])], [[1, 3]]);
});

test('a pair ruled out never matches, in either id order', () => {
  const recs = [rec(5, 'MOBILE_PAYMENT', M), rec(2, 'TRANSFER', M), rec(3, 'TRANSFER', '2026-08-12T12:00:00Z')];
  assert.deepEqual([...dedupe(recs, new Set(['2-5']))], [[5, 3]]);
  assert.equal(dedupe(recs, new Set(['2-5', '3-5'])).size, 0);
});

test('a bank record saved again with Athens time as UTC is a copy of the earlier one', () => {
  const a = named(1, 'TRANSFER', '2026-07-10T12:00:05.000Z', 'Corner Bakery');
  const at = (date: string, note = 'CORNER BAKERY') => named(2, 'TRANSFER', date, note);
  assert.deepEqual([...dedupe([a, at('2026-07-10T15:00:40.500Z')])], [[2, 1]]);
  assert.deepEqual([...dedupe([{ ...a, dateUtc: '2026-01-10T12:00:05.000Z' }, at('2026-01-10T14:00:40.500Z')])], [[2, 1]]);
  const different = [at('2026-07-10T14:00:05Z'), at('2026-07-10T15:02:00Z'), at('2026-07-10T12:00:05Z'), at('2026-07-10T15:00:05Z', 'Book Shop'), { ...at('2026-07-10T15:00:05Z'), account: 'b' }];
  for (const b of different) assert.equal(dedupe([a, b]).size, 0);
  assert.equal(dedupe([a, at('2026-07-10T15:00:05Z')], new Set(['1-2'])).size, 0);
  // the record that stays still absorbs its phone record
  assert.deepEqual([...dedupe([a, at('2026-07-10T15:00:05Z'), named(3, 'MOBILE_PAYMENT', '2026-07-10T12:00:00Z', 'Corner Bakery')])], [[2, 1], [3, 1]]);
});
