import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yearHighlights, type SpendRow } from './highlights.ts';

const row = (day: string, note: string, cents: number, over: Partial<SpendRow> = {}): SpendRow => ({ day, note, cents, oneOff: false, ...over });
const visits = (note: string, days: number[], cents = 500) => days.map((d) => row(`2026-01-${String(d).padStart(2, '0')}`, note, cents));

test('the favourite is the place with the most payments, named as its newest note, and needs five', () => {
  const rows = [...visits('CORNER CAFE 11', [2, 3, 4, 5]), row('2026-01-20', 'Corner Cafe 12', 700), ...visits('Rent', [1], 90_000)];
  assert.deepEqual(yearHighlights(rows, 2026, '2026-02-01').favourite, { name: 'Corner Cafe 12', count: 5, cents: 2700 });
  assert.equal(yearHighlights(rows.slice(1), 2026, '2026-02-01').favourite, null);
});

test('quiet days: complete days without a payment, and the longest run of them', () => {
  const rows = [row('2025-12-30', 'a', 100), ...visits('b', [2, 3, 7])];
  // 1, 4 to 6 and 8 to 9 January; today is not over
  assert.deepEqual(yearHighlights(rows, 2026, '2026-01-10').quiet, { days: 6, longest: 3, until: '2026-01-06' });
  // records that begin inside the year say nothing about the days before
  assert.deepEqual(yearHighlights(rows.slice(1), 2026, '2026-01-10').quiet, { days: 5, longest: 3, until: '2026-01-06' });
});

test('a finished year counts to 31 December, and other years are left out', () => {
  const rows = [row('2025-06-01', 'a', 100), row('2026-12-30', 'b', 200), row('2027-01-01', 'c', 300)];
  const { quiet } = yearHighlights(rows, 2026, '2027-05-05');
  assert.deepEqual(quiet, { days: 364, longest: 363, until: '2026-12-29' });
});

test('the three biggest one-off purchases, and what all of them cost', () => {
  const big = (day: string, note: string, cents: number) => row(day, note, cents, { oneOff: true });
  const rows = [big('2026-01-02', 'Sofa', 40_000), big('2026-02-02', 'Bike', 90_000), big('2026-03-02', 'Lamp', 30_000), big('2026-03-03', 'Desk', 50_000), row('2026-03-04', 'Rent', 99_000)];
  assert.deepEqual(yearHighlights(rows, 2026, '2026-04-01').big, {
    cents: 210_000, count: 4,
    top: [{ name: 'Bike', day: '2026-02-02', cents: 90_000 }, { name: 'Desk', day: '2026-03-03', cents: 50_000 }, { name: 'Sofa', day: '2026-01-02', cents: 40_000 }],
  });
});

test('a year without payments has no highlights', () => {
  assert.deepEqual(yearHighlights([row('2025-06-01', 'a', 100)], 2026, '2026-04-01'), { favourite: null, quiet: null, big: null });
});
