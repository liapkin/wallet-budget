import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyPlan, autoplan, recentMonths, type PlanMonth } from './autoplan.ts';
import { allocation, coreActuals } from './budget.ts';
import { seedToConfig } from './seed.ts';
import type { Config } from './types.ts';

const base = (over: (c: Config) => void = () => {}): Config => {
  const c = seedToConfig(JSON.parse(readFileSync(new URL('../../config/seed-config.example.json', import.meta.url), 'utf8')));
  c.income.netSalaryPerMonth = 200_000;
  c.coreExpenses = [{ key: 'food', label: 'Food', plan: 100_000, source: 'wallet:Groceries', standing: true, inPlan: true }];
  c.allocation.funPerMonth = 20_000;
  c.allocation.goals.sinking.perMonth = 10_000;
  c.caps = { ...c.caps, takeoutPerMonth: 5000, kioskPerMonth: 5000 };
  c.yearlyBills = [];
  c.allocation.annualIrregulars = 0;
  over(c);
  return c;
};
const month = (cfg: Config, { food = 100_000, fun = 20_000, oneOff = 0, unplanned = 0, takeout = 0 } = {}): PlanMonth =>
  ({ month: '2026-01', groups: { Takeout: takeout }, core: coreActuals(cfg, { Groceries: food }, {}), fun, oneOff, unplanned });
const three = (cfg: Config, m = {}) => [month(cfg, m), month(cfg, m), month(cfg, m)];

test('no proposal with fewer than three complete months, without a salary, or when the plan already fits', () => {
  const cfg = base();
  assert.equal(autoplan(cfg, three(cfg).slice(1)), null);
  assert.equal(autoplan(base((c) => (c.income.netSalaryPerMonth = 0)), three(cfg, { fun: 60_000 })), null);
  assert.equal(autoplan(cfg, three(cfg)), null);
});

test('fun steps down a tenth from what is usual, and the parts always sum to the salary', () => {
  const cfg = base();
  const p = autoplan(cfg, three(cfg, { fun: 50_000 }))!;
  assert.equal(p.fun, 45_000);
  const next = applyPlan(cfg, p);
  const a = allocation(next);
  assert.equal(a.core + a.fun + a.sinking + a.investing, 200_000);
  assert.ok(a.investing >= 0);
  assert.equal(cfg.allocation.funPerMonth, 20_000, 'the config given is not changed');
});

test('one-offs of the year size the sinking fund, as far as the pay allows', () => {
  const cfg = base();
  assert.equal(autoplan(cfg, three(cfg, { oneOff: 30_000 }))!.sinking, 30_000);
  // 2000 - 1000 food - 450 fun - 350 kept for investing leaves 200 of the 900 needed
  const p = autoplan(cfg, three(cfg, { fun: 50_000, oneOff: 90_000 }))!;
  assert.deepEqual([p.sinking, p.sinkingNeed], [20_000, 90_000]);
});

test('known yearly bills come before fun', () => {
  const cfg = base((c) => (c.yearlyBills = [{ label: 'Insurance', cents: 240_000, month: 3, day: 1 }]));
  const p = autoplan(cfg, three(cfg, { food: 150_000, fun: 90_000 }))!;
  assert.deepEqual([p.core, p.sinking, p.fun], [{ food: 150_000 }, 20_000, 20_000]);
});

test('fun never takes what is already planned for the sinking fund', () => {
  const cfg = base((c) => (c.allocation.goals.sinking.perMonth = 40_000));
  const p = autoplan(cfg, three(cfg, { food: 130_000, fun: 90_000 }))!;
  assert.deepEqual([p.fun, p.sinking], [20_000, 40_000]);
});

test('half of the planned investing stays, unless core costs leave less than the present fun plan', () => {
  const cfg = base();
  const p = autoplan(cfg, three(cfg, { fun: 90_000 }))!;
  assert.deepEqual([p.fun, p.sinking, p.investing], [55_000, 10_000, 35_000]);
  // odd cents go to investing, not to the sinking fund
  assert.equal(autoplan(base((c) => (c.income.netSalaryPerMonth = 200_330)), three(cfg, { fun: 90_000, oneOff: 90_000 }))!.sinking % 500, 0);
  // 200 left after core: 100 sinking, then fun, nothing to invest
  assert.deepEqual(autoplan(cfg, three(cfg, { food: 180_000, fun: 90_000 }))!.investing, 0);
});

test('core lines only rise', () => {
  const cfg = base();
  assert.deepEqual(autoplan(cfg, three(cfg, { food: 60_000, fun: 50_000 }))!.core, {});
});

test('when core alone passes the pay, nothing goes negative', () => {
  const cfg = base();
  const p = autoplan(cfg, three(cfg, { food: 230_000, fun: 50_000 }))!;
  assert.deepEqual([p.fun, p.sinking], [0, 0]);
});

test('the gap is what a usual month costs above the pay', () => {
  const cfg = base();
  assert.equal(autoplan(cfg, three(cfg, { fun: 70_000, oneOff: 40_000, unplanned: 5000 }))!.gap, 15_000);
  assert.equal(autoplan(cfg, three(cfg, { fun: 50_000 }))!.gap, -50_000);
});

test('takeout and kiosk limits step down too, and keep their usual share of a smaller fun', () => {
  const cfg = base();
  const p = autoplan(cfg, three(cfg, { fun: 50_000, takeout: 30_000 }))!;
  assert.deepEqual([p.takeout, p.kiosk], [27_000, 5000]);
  assert.equal(autoplan(cfg, three(cfg, { food: 180_000, fun: 50_000, takeout: 30_000 }))!.takeout, 6000);
});

test('recentMonths leaves out the running month and months before records are complete', () => {
  const cfg = base((c) => (c.wallet.completeFrom = '2026-02'));
  const spend = Object.fromEntries(['2026-01', '2026-02', '2026-03', '2026-04'].map((m) => [m, { Groceries: { cents: 100, count: 1 } }]));
  assert.deepEqual(recentMonths(cfg, { spend, typed: {} }, '2026-04-15').map((m) => m.month), ['2026-02', '2026-03']);
});

test('other irregular costs of the year are set aside before fun, like the yearly bills', () => {
  const cfg = base((c) => (c.allocation.annualIrregulars = 600_000));
  const p = autoplan(cfg, three(cfg, { fun: 50_000 }))!;
  assert.ok(p.sinking >= 50_000, String(p.sinking));
  assert.equal(p.sinkingNeed, 50_000);
});

test('the limits stay when nothing is left for fun: 0 would switch them off', () => {
  const cfg = base();
  const p = autoplan(cfg, three(cfg, { food: 230_000, fun: 50_000, takeout: 20_000 }))!;
  assert.deepEqual([p.fun, p.takeout, p.kiosk], [0, 5000, 5000]);
});
