import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afford } from './afford.ts';
import { forecast } from './forecast.ts';

const investing = { grossReturn: 0.07, ter: 0.002, inflation: 0.02 };
const base = { cents: 10000, funLeftCents: 4000, forecast: null, sinkingPerMonthCents: 3000, investing };
const f = forecast({
  today: '2026-12-22', balanceCents: 8000, paydays: [{ day: 28, cents: 200000 }], bonusMonths: {}, salaryCents: 200000,
  bills: [], yearly: [], usualMonthlyCents: 36500, recentIncome: [],
});

test('null forecast leaves the cash answers empty', () => {
  assert.deepEqual(afford(base), {
    funLeftAfterCents: -6000, shortBeforePayday: null, lowestBeforePaydayCents: null, sinkingMonths: 3.3,
    investedCents: Math.round(10000 * (1.068 / 1.02) ** 10),
  });
});

test('lowest balance before payday minus the price', () => {
  const short = afford({ ...base, forecast: f });
  assert.equal(short.lowestBeforePaydayCents, -8000); // 8000 - 5 days of 1200 - 10000
  assert.equal(short.shortBeforePayday, true);
  assert.equal(afford({ ...base, cents: 2000, forecast: f }).shortBeforePayday, false);
});

test('no sinking contribution, custom years', () => {
  const r = afford({ ...base, sinkingPerMonthCents: 0 }, 0);
  assert.equal(r.sinkingMonths, null);
  assert.equal(r.investedCents, 10000);
});
