import { test } from 'node:test';
import assert from 'node:assert/strict';
import seed from '../../config/seed-config.example.json' with { type: 'json' };
import { harbourMonths, type HarbourData } from './harbour.ts';
import { seedToConfig } from './seed.ts';
import type { Config } from './types.ts';

// one hand-entered core line of 300, fun 200 (Kiosk), salary 2000
function config(): Config {
  const cfg = seedToConfig(seed);
  cfg.coreExpenses = [{ ...cfg.coreExpenses[0]!, key: 'rent', source: 'wallet:Groceries', plan: 30000, inPlan: true, standing: true }];
  cfg.allocation.funPerMonth = 20000;
  cfg.allocation.funGroups = ['Kiosk'];
  cfg.income.netSalaryPerMonth = 200000;
  cfg.wallet.completeFrom = null;
  return cfg;
}
const cells = (groups: Record<string, number>) => Object.fromEntries(Object.entries(groups).map(([g, cents]) => [g, { cents }]));
const data = (months: Record<string, Record<string, number>>): HarbourData => ({
  spend: Object.fromEntries(Object.entries(months).map(([m, g]) => [m, cells(g)])),
  income: {},
});
const looks = (cfg: Config, d: HarbourData, today: string) => harbourMonths(cfg, d, {}, today).map((s) => s.look);

test('twelve slots, January to December, each the latest month up to today', () => {
  const slots = harbourMonths(config(), data({}), {}, '2026-03-10');
  assert.deepEqual(slots.map((s) => s.month), [
    '2026-01', '2026-02', '2026-03', '2025-04', '2025-05', '2025-06',
    '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12',
  ]);
});

test('in January only January is rebuilt; last year still stands', () => {
  const d = data({ '2025-02': { Groceries: 30000 }, '2025-12': { Groceries: 30000 } });
  const slots = harbourMonths(config(), d, {}, '2026-01-08');
  assert.deepEqual(slots[0], { month: '2026-01', look: 'site', level: 'good', day: 8, days: 31 });
  assert.deepEqual([slots[1], slots[11]], [{ month: '2025-02', look: 'good' }, { month: '2025-12', look: 'good' }]);
});

test('a finished month with no records, or before completeFrom, is an empty plot', () => {
  const cfg = config();
  cfg.wallet.completeFrom = '2026-02';
  const d = data({ '2026-01': { Groceries: 100 }, '2026-02': { Groceries: 100 } });
  assert.deepEqual(looks(cfg, d, '2026-04-02').slice(0, 4), ['empty', 'good', 'empty', 'site']);
});

test('each level has its look', () => {
  const d = data({
    '2026-01': { Groceries: 30000 },
    '2026-02': { Groceries: 20000, Kiosk: 25000 }, // fun over, total within
    '2026-03': { Groceries: 30000, Kiosk: 30000 },
    '2026-04': { Groceries: 30000, Gifts: 200000 },
  });
  assert.deepEqual(looks(config(), d, '2026-05-01').slice(0, 4), ['good', 'tight', 'over', 'red']);
});

test('the site carries the running month level', () => {
  const site = harbourMonths(config(), data({ '2026-05': { Gifts: 210000 } }), {}, '2026-05-20')[4]!;
  assert.deepEqual(site, { month: '2026-05', look: 'site', level: 'red', day: 20, days: 31 });
});

test('no plan reads as tight', () => {
  const cfg = config();
  cfg.coreExpenses = [];
  cfg.allocation.funPerMonth = 0;
  assert.equal(looks(cfg, data({ '2026-01': { Groceries: 100 } }), '2026-02-01')[0], 'tight');
});

test('correcting an old month changes its house', () => {
  const before = data({ '2026-01': { Groceries: 30000, Kiosk: 30000 } });
  const after = data({ '2026-01': { Groceries: 30000, Kiosk: 3000 } });
  assert.equal(looks(config(), before, '2026-03-01')[0], 'over');
  assert.equal(looks(config(), after, '2026-03-01')[0], 'good');
});
