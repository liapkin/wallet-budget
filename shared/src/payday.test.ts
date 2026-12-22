import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paydayPlan } from './payday.ts';
import type { Transfer } from './insights.ts';

const event = (day: string, cents: number, kind: 'income' | 'bill' | 'yearly' = 'bill') => ({ day, label: day, cents, kind });
const transfer = (key: Transfer['key'], cents: number): Transfer => ({ key, label: key, from: 'Payroll', to: 'Savings', cents });
const days = Array.from({ length: 91 }, (_, n) => ({ day: new Date(Date.parse('2026-12-22') + n * 86_400_000).toISOString().slice(0, 10), cents: 0 }));
const run = (over: Partial<Parameters<typeof paydayPlan>[0]> = {}) => paydayPlan({
  today: '2026-12-22',
  balanceCents: 100_000,
  forecast: {
    events: [event('2026-12-24', -10_000), event('2026-12-30', -5_000, 'yearly'), event('2027-01-01', 90_000, 'income'), event('2027-01-01', -7_000)],
    days, perDayCents: 1_000, nextPayday: '2027-01-01',
  },
  salaries: [], transfers: [], done: [], ...over,
});

test('bills and everyday money until the next payday, the rest left', () => {
  const p = run();
  assert.deepEqual(p.bills.map((b) => b.day), ['2026-12-24', '2026-12-30']);
  assert.deepEqual([p.billsCents, p.everydayCents, p.leftCents, p.shortCents, p.nextPayday], [15_000, 10_000, 75_000, 0, '2027-01-01']);
});

test('paid on the latest salary of the last 5 days', () => {
  assert.equal(run({ salaries: [{ day: '2026-12-17', cents: 1 }, { day: '2026-12-20', cents: 1 }] }).paidOn, '2026-12-20');
  assert.equal(run({ salaries: [{ day: '2026-12-17', cents: 1 }] }).paidOn, '2026-12-17');
  assert.equal(run({ salaries: [{ day: '2026-12-16', cents: 1 }, { day: '2026-12-23', cents: 1 }] }).paidOn, null);
});

test('transfers are capped in order so the amounts add up to the balance; done ones are left out', () => {
  const p = run({ transfers: [transfer('emergency', 50_000), transfer('sinking', 40_000), transfer('invest', 30_000)] });
  assert.deepEqual(p.transfers.map((t) => [t.key, t.cents, t.wantedCents]), [['emergency', 50_000, 50_000], ['sinking', 25_000, 40_000], ['invest', 0, 30_000]]);
  assert.equal(p.billsCents + p.everydayCents + p.transfers.reduce((s, t) => s + t.cents, 0) + p.leftCents, 100_000);
  assert.deepEqual(run({ transfers: [transfer('emergency', 50_000)], done: ['emergency'] }).transfers, []);
});

test('short when bills and everyday money exceed the balance', () => {
  const p = run({ balanceCents: 20_000, transfers: [transfer('invest', 1_000)] });
  assert.deepEqual([p.shortCents, p.leftCents, p.transfers[0]!.cents], [5_000, 0, 0]);
});

test('without a next payday, the first 30 days', () => {
  const events = [event('2027-01-21', -100), event('2027-01-22', -200)];
  const p = run({ forecast: { events, days, perDayCents: 10, nextPayday: null } });
  assert.deepEqual([p.nextPayday, p.billsCents, p.everydayCents], [null, 100, 300]);
});
