import { test } from 'node:test';
import assert from 'node:assert/strict';
import { owedStatus, type OwedRow } from './owed.ts';
import type { Owed } from './types.ts';

const debt = (over: Partial<Owed> = {}): Owed => ({ id: 'a', person: 'Νίκος', cents: 10_000, side: 'them', since: '2026-05-10', ...over });
const row = (id: number, cents: number, note = 'IRIS ΝΙΚΟΣ', day = '2026-06-01'): OwedRow =>
  ({ id, note, amountCents: cents, type: cents > 0 ? 'Income' : 'Expenses', dateUtc: `${day}T10:00:00Z` });
const paid = (debts: Owed[], rows: OwedRow[]) => owedStatus(debts, rows).map((d) => [d.debt.id, d.leftCents, d.payments.map((p) => p.id)]);

test('money that comes from the person pays the debt down, in date order', () => {
  assert.deepEqual(paid([debt()], [row(2, 3000, 'IRIS ΝΙΚΟΣ', '2026-07-01'), row(1, 4000)]), [['a', 3000, [1, 2]]]);
});

test('accents, case and lookalike letters do not matter; other people and part of a word do', () => {
  assert.deepEqual(paid([debt()], [row(1, 1000, 'ΝIΚOΣ Κ')]), [['a', 9000, [1]]]);
  assert.deepEqual(paid([debt()], [row(1, 1000, 'ΝΙΚΟΣΙΑ'), row(2, 1000, 'MARIA'), row(3, 1000, '')]), [['a', 10_000, []]]);
  assert.deepEqual(paid([debt({ person: 'Nikos Papas' })], [row(1, 1000, 'Nikos Georgiou'), row(2, 1000, 'PAPAS NIKOS')]), [['a', 9000, [2]]]);
});

test('only the right direction counts, from the day the debt began', () => {
  assert.deepEqual(paid([debt()], [row(1, -1000), row(2, 1000, 'ΝΙΚΟΣ', '2026-05-09'), row(3, 1000, 'ΝΙΚΟΣ', '2026-05-10')]), [['a', 9000, [3]]]);
  assert.deepEqual(paid([debt({ side: 'me' })], [row(1, -1000), row(2, 1000)]), [['a', 9000, [1]]]);
});

test('a payment larger than what is left is not this debt', () => {
  assert.deepEqual(paid([debt()], [row(1, 10_001), row(2, 10_000)]), [['a', 0, [2]]]);
});

test('a payment counts for one debt only, the oldest first', () => {
  const debts = [debt({ id: 'new', since: '2026-05-20' }), debt({ id: 'old', cents: 2000 })];
  assert.deepEqual(paid(debts, [row(1, 2000), row(2, 1500)]), [['new', 8500, [2]], ['old', 0, [1]]]);
});
