import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextYearly, suggestYearly, yearlySetAside } from './yearly.ts';
import type { RecurringItem } from './recurring.ts';

const bill = (label: string, month: number, day: number, cents = 1000) => ({ label, cents, month, day });
const row = (day: string, cents: number, note = 'CAR INSURANCE') => ({ note, grp: 'Car', amountCents: -cents, dateUtc: `${day}T10:00:00.000Z` });
const TODAY = '2026-12-22';
const PAIR = [row('2025-11-10', 30000), row('2026-11-10', 32000)];
const FOUND = [{ label: 'CAR INSURANCE', cents: 32000, month: 11, day: 10 }];

test('next dates are sorted, today counts, past rolls over', () => {
  const next = nextYearly([bill('a', 12, 21), bill('b', 12, 22), bill('c', 12, 31)], TODAY);
  assert.deepEqual(next.map((b) => [b.label, b.nextDay]), [['b', '2026-12-22'], ['c', '2026-12-31'], ['a', '2027-12-21']]);
});

test('29 February clamps to month end outside leap years', () => {
  const leap = [bill('a', 2, 29)];
  assert.equal(nextYearly(leap, '2027-01-01')[0]!.nextDay, '2027-02-28');
  assert.equal(nextYearly(leap, '2027-03-01')[0]!.nextDay, '2028-02-29');
  assert.equal(nextYearly(leap, '2027-02-28')[0]!.nextDay, '2027-02-28');
});

test('two payments a year apart are suggested', () => {
  assert.deepEqual(suggestYearly(PAIR, [], [], TODAY), FOUND);
});

const monthly = [{ merchant: 'car insurance' } as RecurringItem];
const visits = ['2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01'].map((d) => row(d, 31000));
const cases: [string, ReturnType<typeof row>[], number, RecurringItem[]?, ReturnType<typeof bill>[]?][] = [
  ['350 days apart', [row('2025-11-25', 30000), PAIR[1]!], 1],
  ['380 days apart', [row('2025-10-26', 30000), PAIR[1]!], 1],
  ['349 days apart', [row('2025-11-26', 30000), PAIR[1]!], 0],
  ['381 days apart', [row('2025-10-25', 30000), PAIR[1]!], 0],
  ['amounts too different', [row('2025-11-10', 10000), PAIR[1]!], 0],
  ['latest payment too old', [row('2024-11-10', 30000), row('2025-11-10', 30000)], 0],
  ['already monthly', PAIR, 0, monthly],
  ['already listed', PAIR, 0, [], [bill('Car insurance #2', 11, 1)]],
  ['four payments in the last 380 days', [PAIR[0]!, ...visits.slice(1), PAIR[1]!], 1],
  ['more than four payments', [PAIR[0]!, ...visits, PAIR[1]!], 0],
  ['refunds are not payments', PAIR.map((r) => ({ ...r, amountCents: -r.amountCents })), 0],
  ['no merchant words', PAIR.map((r) => ({ ...r, note: '#1 23' })), 0],
];
for (const [name, rows, count, items = [], bills = []] of cases) {
  test(`suggest: ${name}`, () => assert.equal(suggestYearly(rows, items, bills, TODAY).length, count));
}

test('set aside rounds the month up', () => {
  assert.deepEqual(yearlySetAside([bill('a', 1, 1, 1000)], 201), { yearCents: 1201, monthCents: 101 });
  assert.deepEqual(yearlySetAside([], 0), { yearCents: 0, monthCents: 0 });
});
