import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestPlan } from './tuning.ts';

const cases: [string, number, number[], number | null][] = [
  ['under 3 values', 10_000, [20_000, 20_000], null],
  ['median rounded up to 500', 10_000, [30_000, 12_001, 100], 12_500],
  ['even count', 10_000, [12_000, 13_000, 14_000, 90_000], 13_500],
  ['lower suggestion', 10_000, [6000, 6000, 6000], 6000],
  ['exactly 10% off', 10_000, [11_000, 11_000, 11_000], null],
  ['over 10% but not over 500 cents', 2000, [2500, 2500, 2500], null],
  ['rounded up, still below plan', 10_000, [8900, 8900, 8900], 9000],
  ['rounded value equals plan', 0, [-1000, -1000, -1000], null],
  ['plan 0', 0, [501, 501, 501], 1000],
  ['plan 0, small median', 0, [500, 500, 500], null],
  ['never negative', 10_000, [-100, -100, -100], 0],
];
for (const [name, plan, actuals, expected] of cases) {
  test(name, () => assert.equal(suggestPlan(plan, actuals), expected));
}
