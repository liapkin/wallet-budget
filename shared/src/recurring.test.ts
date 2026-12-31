import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recurring, recurringTotal } from './recurring.ts';

const row = (day: string, cents: number, note = 'STREAMING SERVICE', grp = 'Fun') => ({ note, grp, amountCents: -cents, dateUtc: `${day}T10:00:00.000Z` });
const run = (days: string[], cents: number | number[] = 1000, note?: string) =>
  days.map((d, i) => row(d, Array.isArray(cents) ? cents[i]! : cents, note));
const MONTHS = ['2026-09-05', '2026-10-05', '2026-11-05'];

test('three monthly payments make an item', () => {
  const items = recurring(run(MONTHS), '2026-11-20');
  assert.deepEqual(items, [{ merchant: 'streaming service', note: 'STREAMING SERVICE', group: 'Fun', cents: 1000, lastDay: '2026-11-05', nextDay: '2026-12-05', count: 3, rise: null }]);
  assert.equal(recurringTotal([...items, ...items]), 2000);
});

test('note and group come from the latest record; input order is irrelevant', () => {
  const rows = [row('2026-11-05', 1000, 'Gym #3', 'Health'), row('2026-09-05', 1000, 'GYM #1'), row('2026-10-05', 1000, 'GYM #2')];
  const [item] = recurring(rows, '2026-11-20');
  assert.equal(item!.note, 'Gym #3');
  assert.equal(item!.group, 'Health');
});

const cases: [string, ReturnType<typeof run>, string, number][] = [
  ['two payments', run(MONTHS.slice(1)), '2026-11-20', 0],
  ['gap of 25 days', run(['2026-09-01', '2026-09-26', '2026-10-21']), '2026-10-30', 3],
  ['gap of 36 days', run(['2026-09-01', '2026-10-07', '2026-11-12']), '2026-11-20', 3],
  ['gap of 24 days', run(['2026-09-01', '2026-09-25', '2026-10-19']), '2026-10-30', 0],
  ['gap of 37 days', run(['2026-09-01', '2026-10-08', '2026-11-14']), '2026-11-20', 0],
  ['amount 50% off median', run(MONTHS, [1000, 1000, 1500]), '2026-11-20', 3],
  ['amount over 50% off median', run(MONTHS, [1000, 1000, 1501]), '2026-11-20', 0],
  ['old break, recent run counts', run(['2026-01-05', '2026-06-05', ...MONTHS]), '2026-11-20', 3],
  ['old outlier amount is dropped', run(['2026-08-05', ...MONTHS], [9000, 1000, 1000, 1000]), '2026-11-20', 3],
  ['last paid 44 days ago', run(MONTHS), '2026-12-19', 3],
  ['last paid 45 days ago', run(MONTHS), '2026-12-20', 0],
  ['no merchant words', run(MONTHS, 1000, '#123 45'), '2026-11-20', 0],
  ['refunds are not payments', run(MONTHS, -1000), '2026-11-20', 0],
];
for (const [name, rows, today, count] of cases) {
  test(name, () => assert.equal(recurring(rows, today)[0]?.count ?? 0, count));
}

test('days are Athens days', () => {
  const rows = run(MONTHS).map((r) => ({ ...r, dateUtc: r.dateUtc.replace('05T10', '05T23') }));
  assert.equal(recurring(rows, '2026-11-20')[0]!.lastDay, '2026-11-06');
});

const next: [string, string[], string][] = [
  ['clamped to month end', ['2025-11-30', '2025-12-31', '2026-01-31'], '2026-02-28'],
  ['back to the usual day after a short month', ['2025-12-31', '2026-01-31', '2026-02-28', '2026-03-31'], '2026-04-30'],
  ['usual day survives a drifted last payment', ['2026-08-31', '2026-10-01', '2026-10-31', '2026-12-02'], '2026-12-31'],
  ['weekend drift inside the month', ['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-07'], '2026-12-05'],
  ['year boundary', ['2026-10-15', '2026-11-15', '2026-12-15'], '2027-01-15'],
];
for (const [name, days, expected] of next) {
  test(`nextDay: ${name}`, () => assert.equal(recurring(run(days), days.at(-1)!)[0]!.nextDay, expected));
}

const rises: [string, number[], { fromCents: number; toCents: number } | null][] = [
  ['step up', [1000, 1010, 1100], { fromCents: 1005, toCents: 1100 }],
  ['exactly 2% is not a rise', [1000, 1000, 1020], null],
  ['just above 2%', [1000, 1000, 1021], { fromCents: 1000, toCents: 1021 }],
  ['variable bill', [1000, 1100, 1300], null],
  ['drop', [1000, 1000, 800], null],
];
for (const [name, cents, rise] of rises) {
  test(`rise: ${name}`, () => assert.deepEqual(recurring(run(MONTHS, cents), '2026-11-20')[0]!.rise, rise));
}

test('sorted by nextDay then merchant', () => {
  const rows = [...run(MONTHS, 1, 'zeta'), ...run(MONTHS, 1, 'beta'), ...run(['2026-09-03', '2026-10-03', '2026-11-03'], 1, 'omega')];
  assert.deepEqual(recurring(rows, '2026-11-20').map((i) => i.merchant), ['omega', 'beta', 'zeta']);
});

const power = (day: string, cents: number, note: string) => row(day, cents, note, 'Utilities');
const POWER = [power('2026-03-10', 8000, 'DEI BILL PAYMENT'), power('2026-04-08', 7000, 'ΠΛΗΡΩΜΗ Δ.Ε.Η.'), power('2026-05-09', 11000, 'ΠΛΗΡΩΜΗ Δ.Ε.Η.'),
  power('2026-07-12', 4000, 'ΙRΙS-Δ.Ε.Η.'), power('2026-08-10', 7500, 'DΕΙ ΒΙLL ΡΑΥΜΕΝΤ')];

test('a bill group: one bill under several names, changing amounts and a skipped month', () => {
  const [item, ...rest] = recurring(POWER, '2026-08-15', ['Utilities']);
  assert.equal(rest.length, 0);
  assert.deepEqual([item!.merchant, item!.count, item!.cents, item!.range], ['dei', 5, 7500, { lowCents: 4000, highCents: 11000 }]);
  assert.equal(recurring(POWER, '2026-08-15').length, 0);
});

test('a renamed company stays one bill, and its other bill stays apart', () => {
  const rows = [...run(MONTHS.slice(0, 2), 2000, 'COSMO MOBILE TELCO'), ...run(MONTHS, 1300, 'COSMO FIXED TELCO'), row('2026-11-06', 2000, 'TELE MOBILE TELCO')];
  assert.deepEqual(recurring(rows, '2026-11-20').map((i) => [i.merchant, i.count]), [['cosmo fixed telco', 3], ['tele mobile telco', 3]]);
});

test('a subscription is found among other purchases of the same shop', () => {
  const rows = [...run(MONTHS, 899, 'APP STORE'), row('2026-09-20', 4499, 'APP STORE'), row('2026-11-07', 2997, 'APP STORE')];
  assert.deepEqual(recurring(rows, '2026-11-20').map((i) => [i.merchant, i.cents, i.count]), [['app store 899', 899, 3]]);
});

test('a bill group without notes is one bill; named shops are not', () => {
  const rent = MONTHS.map((d, i) => row(d, 40000, i ? '' : 'Rent', 'Rent'));
  const fuel = MONTHS.map((d, i) => row(d, 5000, `STATION ${'ABC'[i]!.repeat(3)}`, 'Fuel'));
  assert.deepEqual(recurring([...rent, ...fuel], '2026-11-20', ['Rent', 'Fuel']).map((i) => [i.merchant, i.note, i.count]), [['rent', 'Rent', 3]]);
});

test('a late bill is marked and leaves the total; a bill every 2 months counts half', () => {
  assert.equal(recurring(run(MONTHS), '2026-12-10')[0]!.late, undefined);
  const late = recurring(run(MONTHS), '2026-12-11');
  assert.equal(late[0]!.late, true);
  assert.equal(recurringTotal(late), 0);
  const water = recurring(['2026-06-10', '2026-08-10', '2026-10-10'].map((d) => power(d, 2100, 'WATER CO')), '2026-11-01', ['Utilities']);
  assert.deepEqual([water[0]!.everyMonths, water[0]!.nextDay, recurringTotal(water)], [2, '2026-12-10', 1050]);
});
