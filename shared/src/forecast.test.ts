import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecast, paydays, usualMonthly, whatIf } from './forecast.ts';
import type { RecurringItem } from './recurring.ts';

const inc = (day: string, cents: number) => ({ day, cents });
const MONTHS = ['2026-09', '2026-10', '2026-11'];
const history = MONTHS.flatMap((m) => [inc(`${m}-27`, 90000), inc(`${m}-12`, 110000)]);
const bill = (nextDay: string, cents = 1000) => ({ merchant: 'rent', note: 'RENT', cents, nextDay }) as RecurringItem;
const run = (over: Partial<Parameters<typeof forecast>[0]> = {}) =>
  forecast({
    today: '2026-12-22', balanceCents: 100000, paydays: [], bonusMonths: {}, salaryCents: 200000,
    bills: [], yearly: [], usualMonthlyCents: 0, recentIncome: [], ...over,
  });
const eventDays = (f: ReturnType<typeof run>, kind: string) => f.events.filter((e) => e.kind === kind).map((e) => e.day);

test('two paydays a month, medians per position', () => {
  assert.deepEqual(paydays(history, 200000, '2026-12-22'), [{ day: 12, cents: 110000 }, { day: 27, cents: 90000 }]);
});

test('an extra bonus payment does not become a payday', () => {
  const extra = [...history, inc('2026-10-05', 50000)];
  assert.deepEqual(paydays(extra, 200000, '2026-12-22'), paydays(history, 200000, '2026-12-22'));
});

test('small incomes and the current month are ignored', () => {
  const noise = [...history, ...MONTHS.map((m) => inc(`${m}-01`, 39999)), inc('2026-12-01', 500000)];
  assert.deepEqual(paydays(noise, 200000, '2026-12-22'), paydays(history, 200000, '2026-12-22'));
});

test('no history falls back to salary at month end; salary 0 gives none', () => {
  assert.deepEqual(paydays([], 200000, '2026-12-22'), [{ day: 31, cents: 200000 }]);
  assert.deepEqual(paydays(history.slice(0, 2), 200000, '2026-12-22'), [{ day: 31, cents: 200000 }]);
  assert.deepEqual(paydays([], 0, '2026-12-22'), []);
});

test('usual month is the median, never negative', () => {
  assert.equal(usualMonthly([300, 100, 200]), 200);
  assert.equal(usualMonthly([101, 102]), 102);
  assert.equal(usualMonthly([]), 0);
  assert.equal(usualMonthly([-5]), 0);
});

test('today keeps the balance, later days subtract usual spend', () => {
  const f = run({ usualMonthlyCents: 36500, horizon: 3 });
  assert.equal(f.perDayCents, 1200);
  assert.deepEqual(f.days, [
    { day: '2026-12-22', cents: 100000 }, { day: '2026-12-23', cents: 98800 },
    { day: '2026-12-24', cents: 97600 }, { day: '2026-12-25', cents: 96400 },
  ]);
});

test('no paydays: safe and below zero look at the whole horizon', () => {
  const f = run({ usualMonthlyCents: 3650000 });
  assert.equal(f.days.length, 91);
  assert.equal(f.nextPayday, null);
  assert.equal(f.safeCents, 0);
  assert.equal(f.belowZeroDay, '2026-12-23');
  assert.deepEqual(f.lowest, f.days[90]);
});

test('lowest is the earliest on ties', () => {
  assert.deepEqual(run().lowest, { day: '2026-12-22', cents: 100000 });
});

test('month-end payday and bill clamp across February', () => {
  const f = run({ today: '2027-01-15', paydays: [{ day: 31, cents: 200000 }], bills: [bill('2027-01-31')] });
  assert.deepEqual(eventDays(f, 'income'), ['2027-01-31', '2027-02-28', '2027-03-31']);
  assert.deepEqual(eventDays(f, 'bill'), ['2027-01-31', '2027-02-28', '2027-03-31']);
});

test('a late bill lands tomorrow and then keeps its own day', () => {
  const f = run({ bills: [bill('2026-12-20')], horizon: 60 });
  assert.deepEqual(eventDays(f, 'bill'), ['2026-12-23', '2027-01-20', '2027-02-20']);
  assert.deepEqual(f.events[0], { day: '2026-12-23', label: 'RENT', cents: -1000, kind: 'bill' });
  assert.equal(f.days[1]!.cents, 99000);
});

test('yearly bill due today lands tomorrow', () => {
  const f = run({ yearly: [{ label: 'Tax', cents: 5000, month: 12, day: 22 }] });
  assert.deepEqual(f.events, [{ day: '2026-12-23', label: 'Tax', cents: -5000, kind: 'yearly' }]);
});

const PAY = [{ day: 20, cents: 200000 }];
const first = (over: Parameters<typeof run>[0]) => eventDays(run(over), 'income')[0];

test('today = payday: received is skipped, not received lands tomorrow', () => {
  const p = { paydays: [{ day: 22, cents: 200000 }] };
  assert.equal(first(p), '2026-12-23');
  assert.equal(first({ ...p, recentIncome: [inc('2026-12-22', 200000)] }), '2027-01-22');
});

test('payday received within 5 days and half the amount is skipped', () => {
  assert.equal(first({ paydays: PAY, recentIncome: [inc('2026-12-15', 100000)] }), '2027-01-20');
  assert.equal(first({ paydays: PAY, recentIncome: [inc('2026-12-14', 200000)] }), '2026-12-23');
  assert.equal(first({ paydays: PAY, recentIncome: [inc('2026-12-20', 99999)] }), '2026-12-23');
});

test('an unreceived payday older than 5 days is dropped', () => {
  assert.equal(first({ paydays: [{ day: 17, cents: 1 }] }), '2026-12-23');
  assert.equal(first({ paydays: [{ day: 16, cents: 1 }] }), '2027-01-16');
});

test('one income settles only one of two close paydays', () => {
  const p = [{ day: 24, cents: 100000 }, { day: 26, cents: 100000 }];
  assert.equal(first({ paydays: p, recentIncome: [inc('2026-12-21', 100000)] }), '2026-12-26');
});

test('safe amount stops before the next payday', () => {
  const f = run({ paydays: [{ day: 28, cents: 200000 }], bills: [bill('2026-12-24', 30000), bill('2026-12-29', 90000)] });
  assert.equal(f.nextPayday, '2026-12-28');
  assert.equal(f.safeCents, 70000);
  assert.equal(f.belowZeroDay, null);
});

test('bonus month pays on the last payday of that month', () => {
  const f = run({ paydays: [{ day: 12, cents: 100000 }, { day: 27, cents: 100000 }], bonusMonths: { december: 0.25, january: 1 }, horizon: 45 });
  assert.deepEqual(f.events.filter((e) => e.label === 'Bonus').map((e) => [e.day, e.cents]), [['2026-12-27', 50000], ['2027-01-27', 200000]]);
});

test('a bonus whose payday has passed is not added', () => {
  const f = run({ paydays: PAY, bonusMonths: { december: 1 }, horizon: 30 });
  assert.equal(f.events.filter((e) => e.label === 'Bonus').length, 0);
});

test('pay that lands around a month boundary counts once', () => {
  const first = [{ day: 1, cents: 200000 }];
  // the 1st paid early, on the 30th
  const early = run({ today: '2026-11-30', paydays: first, recentIncome: [inc('2026-10-30', 200000), inc('2026-11-30', 200000)], horizon: 40 });
  assert.deepEqual(eventDays(early, 'income'), ['2027-01-01']);
  // due on the 30th, still missing on the 2nd
  const late = run({ today: '2026-12-02', paydays: [{ day: 30, cents: 200000 }], recentIncome: [inc('2026-10-30', 200000)], horizon: 30 });
  assert.deepEqual(eventDays(late, 'income'), ['2026-12-03', '2026-12-30']);
});

const MID = MONTHS.map((m) => inc(`${m}-15`, 120000));
const TWICE = [{ day: 15, cents: 120000 }, { day: 30, cents: 80000 }];
const second = (...days: string[]) => days.map((d) => inc(d, 80000));

test('any pay schedule adds up to the net salary each month', () => {
  const every = (step: number, cents: number) => Array.from({ length: Math.floor(109 / step) + 1 }, (_, n) =>
    inc(new Date(Date.UTC(2026, 8, 4 + n * step)).toISOString().slice(0, 10), cents));
  const schedules = {
    monthly: MONTHS.map((m) => inc(`${m}-28`, 200000)),
    twiceMonthly: MONTHS.flatMap((m) => [inc(`${m}-01`, 100000), inc(`${m}-15`, 100000)]),
    biweekly: every(14, 92308),
    weekly: every(7, 46154),
  };
  for (const [name, incomes] of Object.entries(schedules)) {
    assert.equal(paydays(incomes, 200000, '2026-12-22').reduce((sum, p) => sum + p.cents, 0), 200000, name);
  }
});

test('pay that slips past the month end or skips a month stays a payday', () => {
  assert.deepEqual(paydays([...MID, ...second('2026-10-01', '2026-10-30', '2026-11-30')], 200000, '2026-12-22'), TWICE);
  assert.deepEqual(paydays([...MID.slice(1), ...second('2026-09-30', '2026-10-30', '2026-11-30')], 200000, '2026-12-22'), TWICE);
  assert.deepEqual(paydays([...MID, ...second('2026-09-30', '2026-11-01', '2026-12-01')], 200000, '2026-12-22').map((p) => p.day), [1, 15]);
});

test('back pay and bonuses inside a deposit do not raise the usual pay', () => {
  const late = second('2026-09-30', '2026-10-30', '2026-11-30');
  // one deposit with back pay on top, then a normal one paid early
  assert.deepEqual(paydays([inc('2026-10-15', 215000), inc('2026-11-13', 121500), ...late], 200000, '2026-12-22'), TWICE);
  // a month later: back pay, normal, an allowance on top, and a separate bonus
  const after = [inc('2026-10-15', 215000), inc('2026-11-13', 121500), inc('2026-12-15', 190000), inc('2026-12-17', 90000)];
  assert.deepEqual(paydays([...after, ...second('2026-10-30', '2026-11-30', '2026-12-30')], 200000, '2027-01-10'), TWICE);
});

test('a bonus that already arrived is not expected again, nor taken for the salary', () => {
  const labels = (...recentIncome: { day: string; cents: number }[]) =>
    run({ paydays: TWICE, bonusMonths: { december: 1 }, horizon: 30, recentIncome }).events.map((e) => `${e.day} ${e.label}`);
  const paid = ['2026-12-30 Salary', '2027-01-15 Salary'];
  assert.deepEqual(labels(inc('2026-12-15', 120000)), ['2026-12-30 Salary', '2026-12-30 Bonus', '2027-01-15 Salary']);
  assert.deepEqual(labels(inc('2026-12-18', 200000), inc('2026-12-15', 120000)), paid);
  assert.deepEqual(labels(inc('2026-12-15', 190000), inc('2026-12-17', 90000)), paid); // smaller than planned
  assert.deepEqual(labels(inc('2026-12-15', 190000)), paid); // inside the salary
});

const base = () => run({
  paydays: [{ day: 28, cents: 50000 }], bills: [bill('2026-12-24', 3000)], yearly: [{ label: 'Insurance', cents: 7000, month: 1, day: 10 }], usualMonthlyCents: 30000,
});
const nothing = { billChanges: [], cancelled: [], saveMoreCents: 0 };
const billCents = (f: ReturnType<typeof run>) => [...new Set(f.events.filter((e) => e.label === 'RENT').map((e) => e.cents))];

test('what if: no change gives the same forecast', () => {
  assert.deepEqual(whatIf(base(), nothing), base());
});

test('what if: a changed bill, never below 0', () => {
  const dearer = whatIf(base(), { ...nothing, billChanges: [{ label: 'RENT', deltaCents: 500 }] });
  assert.deepEqual(billCents(dearer), [-3500]);
  assert.equal(dearer.safeCents, base().safeCents - 500);
  assert.deepEqual(billCents(whatIf(base(), { ...nothing, billChanges: [{ label: 'RENT', deltaCents: -9000 }] })), [0]);
});

test('what if: cancelled bills go, pay stays', () => {
  const f = whatIf(base(), { ...nothing, cancelled: ['RENT', 'Insurance', 'Salary'] });
  assert.deepEqual([...new Set(f.events.map((e) => e.label))], ['Salary']);
  assert.equal(f.nextPayday, '2026-12-28');
});

test('what if: saving more leaves on the first of each following month and moves the lowest point', () => {
  const f = whatIf(base(), { ...nothing, saveMoreCents: 100000 });
  assert.deepEqual(f.events.filter((e) => e.label === 'Extra saving').map((e) => e.day), ['2027-01-01', '2027-02-01', '2027-03-01']);
  assert.equal(f.days.at(-1)!.cents, base().days.at(-1)!.cents - 300000);
  assert.equal(f.lowest.cents, Math.min(...f.days.map((d) => d.cents)));
  assert.ok(f.lowest.cents < 0);
});
