import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allocation, annualInvesting, capsFor, coreActuals, goalEta, monthStatus, monthVerdict, plannedGroups, savings, savingsAccounts, suggestSplit, closeLimits, soFar } from './budget.ts';
import { seedToConfig } from './seed.ts';

const seed = () => seedToConfig(JSON.parse(readFileSync(new URL('../../config/seed-config.example.json', import.meta.url), 'utf8')));
const full = seed();
for (const l of full.coreExpenses) l.inPlan = true;
const real = seed();

test('allocation sums to salary, all lines in plan', () => {
  const a = allocation(full);
  assert.equal(a.core, 113000);
  assert.equal(a.core + a.fun + a.sinking + a.investing, a.salary);
  assert.equal(a.investing, 52000);
  assert.equal(annualInvesting(full), 52000 * 12 + 2 * 200000);
});

test('lines with inPlan=false are left out', () => {
  assert.equal(allocation(real).investing, 58000);
  assert.equal(annualInvesting(real), 58000 * 12 + 2 * 200000);
});

test('caps apply from applyFrom; bufferMonth yields null when set', () => {
  assert.equal(capsFor('2026-12', real), null);
  assert.deepEqual(capsFor('2027-01', real), { Takeout: 6000, Kiosk: 3000 });
  const c = seed();
  c.caps.bufferMonth = '2027-02';
  assert.equal(capsFor('2027-02', c), null);
  assert.deepEqual(capsFor('2027-03', c), { Takeout: 6000, Kiosk: 3000 });
});

test('savings: fallback, goal accounts, per-goal have/target', () => {
  assert.deepEqual(savings(real, {}), { total: 500000, emergency: { have: 0, target: 400000 }, sinking: { have: 0, target: 300000 } });
  const c = seed();
  c.allocation.goals.emergency.accounts = ['A'];
  c.allocation.goals.sinking.accounts = ['B'];
  c.allocation.cashSavings = 1000;
  const s = savings(c, { A: 5000, B: 700, C: 9, D: 3 });
  assert.equal(s.total, 5000 + 700 + 1000);
  assert.deepEqual(s.emergency, { have: 5000, target: 400000 });
  assert.deepEqual(s.sinking, { have: 700, target: 300000 });
});

test('savingsAccounts: union of goal accounts', () => {
  const c = seed();
  c.allocation.goals.emergency.accounts = ['A', 'B'];
  c.allocation.goals.sinking.accounts = ['B', 'C'];
  assert.deepEqual(savingsAccounts(c), ['A', 'B', 'C']);
});

test('core actuals: wallet-fed plus typed, untyped manual assumed at plan, non-standing hidden', () => {
  const r = coreActuals(real, { Groceries: 30000, Fuel: 2000, Transport: 500 }, { groceries: 5000, rent: 40000 });
  const by = Object.fromEntries(r.map((x) => [x.key, x.actual]));
  assert.equal(by['groceries'], 35000);
  assert.equal(by['transport'], 2500);
  assert.equal(by['rent'], 40000);
  const gym = r.find((x) => x.key === 'gym')!;
  assert.equal(gym.actual, gym.plan);
  assert.equal(gym.assumed, true);
  assert.equal(r.find((x) => x.key === 'rent')!.assumed, false);
  assert.equal(coreActuals(real, {}, { gym: 0 }).find((x) => x.key === 'gym')!.actual, 0);
  const st = monthStatus(real, {}, {});
  assert.equal(st.core, st.lines.filter((l) => l.assumed).reduce((s, l) => s + l.plan, 0));
  assert.ok(!('training' in by));
  assert.equal(coreActuals(real, {}, { training: 6000 }).find((x) => x.key === 'training')!.actual, 6000);
});

test('month status', () => {
  const s = monthStatus(real, { Groceries: 10000, Takeout: 2000, Car: 3000, Transfer: 5000, Income: 100 }, { rent: 40000 });
  assert.equal(s.fun, 2000);
  assert.equal(s.unplanned, 3000);
  // typed rent + wallet groceries + untyped utilities, household, gym and phone at plan
  assert.equal(s.core, 50000 + 21000);
  assert.equal(s.leftOver, 200000 - 71000 - 2000 - 3000);
});

test('goalEta: months to close the gap at the monthly cap', () => {
  assert.equal(goalEta(50000, 0), null);
  assert.equal(goalEta(0, 25000), 0);
  assert.equal(goalEta(50000, 25000), 2);
  assert.equal(goalEta(25001, 25000), 2);
});

test('plannedGroups: everything outside it is unplanned', () => {
  const p = plannedGroups(real);
  for (const g of [...real.allocation.funGroups, ...real.wallet.excludedGroups, 'Income']) assert.ok(p.has(g));
  assert.equal(p.has('Never planned'), false);
  assert.equal(monthStatus(real, { 'Never planned': 700 }, {}).unplanned, 700);
});

test('cash split fills unpaid cash lines in order, capped by the withdrawal', () => {
  const c = seed();
  c.coreExpenses = [
    { key: 'rent', label: 'Rent', plan: 40000, source: 'wallet:Rent', cash: true },
    { key: 'gym', label: 'Gym', plan: 4000, source: 'wallet:Sport', cash: true },
    { key: 'cleaner', label: 'Cleaner', plan: 5000, source: 'wallet:Cleaning', cash: true },
    { key: 'extra', label: 'Extra', plan: 6000, source: 'wallet:Extra', cash: true, standing: false },
    // not fed by records, so a split could not pay it
    { key: 'hand', label: 'Hand', plan: 6000, source: 'manual', cash: true },
  ];
  const cents = (withdrawal: number) => suggestSplit(c, { Sport: 1000 }, {}, withdrawal).map((p) => [p.key, p.cents]);
  assert.deepEqual(cents(100000), [['rent', 40000], ['gym', 3000], ['cleaner', 5000], ['extra', 0]]);
  assert.deepEqual(cents(41000), [['rent', 40000], ['gym', 1000], ['cleaner', 0], ['extra', 0]]);
});

const linkCfg = () => {
  const c = seed();
  c.coreExpenses = [
    { key: 'cleaner', label: 'Cleaner', plan: 5000, source: 'manual' },
    { key: 'gym', label: 'Gym', plan: 4000, source: 'wallet:Sport', cash: true },
    { key: 'food', label: 'Food', plan: 20000, source: 'wallet:Groceries' },
    { key: 'extra', label: 'Extra', plan: 6000, source: 'manual', standing: false },
  ];
  c.allocation.funGroups = ['Fun'];
  c.wallet.excludedGroups = ['Cash withdrawal'];
  return c;
};
const spent = { Fun: 9000, Groceries: 3000, Sport: 1000 };

test('one-off purchases leave fun and unplanned, but never core', () => {
  const c = linkCfg();
  const spend = { Fun: 50000, Car: 45000, Groceries: 12000, 'Cash withdrawal': 20000 };
  const before = monthStatus(c, spend, {});
  const s = monthStatus(c, spend, {}, {}, 0, { Fun: 40000, Car: 39500, Groceries: 12000, 'Cash withdrawal': 20000 });
  assert.deepEqual([s.fun, s.unplanned, s.oneOff, s.core], [10000, 5500, 79500, before.core]);
  assert.equal(s.leftOver, before.leftOver + 79500);
  assert.equal(before.oneOff, 0);
});

test('a fun group feeding a shown core line counts only in core', () => {
  const c = linkCfg();
  c.allocation.funGroups = ['Fun', 'Sport'];
  const s = monthStatus(c, spent, {});
  assert.equal(s.fun, 9000);
  assert.equal(s.lines.find((l) => l.key === 'gym')!.actual, 1000);
  // a non-standing line is hidden until something is entered; until then its spend stays in fun
  c.coreExpenses.find((l) => l.key === 'gym')!.standing = false;
  assert.equal(monthStatus(c, spent, {}).fun, 10000);
  assert.equal(monthStatus(c, spent, { gym: 500 }).fun, 9000);
  assert.equal(monthStatus(c, spent, {}, { gym: { Fun: 2000 } }).fun, 7000);
});

test('linked: a fun record moves to core and clears the assumed plan', () => {
  const c = linkCfg();
  const before = monthStatus(c, spent, {});
  const s = monthStatus(c, spent, {}, { cleaner: { Fun: 3000 } });
  const line = s.lines.find((l) => l.key === 'cleaner')!;
  assert.deepEqual([line.actual, line.assumed, line.linked], [3000, false, 3000]);
  assert.equal(s.fun, before.fun - 3000);
  assert.equal(s.core, before.core - 5000 + 3000);
  assert.equal(s.leftOver, c.income.netSalaryPerMonth - s.core - s.fun - s.unplanned);
});

test('linked: from a fed line to a typed one, replacing the typed amount', () => {
  const s = monthStatus(linkCfg(), spent, { cleaner: 500 }, { cleaner: { Groceries: 2000 } });
  assert.deepEqual(s.lines.map((l) => [l.key, l.actual, l.linked]), [['cleaner', 2000, 2000], ['gym', 1000, 0], ['food', 1000, 0]]);
});

test('linked: a fed line keeps its typed cash on top', () => {
  const s = monthStatus(linkCfg(), spent, { food: 500 }, { food: { Fun: 2000 } });
  assert.equal(s.lines.find((l) => l.key === 'food')!.actual, 3000 + 500 + 2000);
});

test('linked: a group never counted only adds to the line; non-standing shows', () => {
  const c = linkCfg();
  const before = monthStatus(c, spent, {});
  const s = monthStatus(c, spent, {}, { extra: { 'Cash withdrawal': 7000 } });
  assert.equal(s.lines.find((l) => l.key === 'extra')!.actual, 7000);
  assert.deepEqual([s.fun, s.unplanned, s.core], [before.fun, before.unplanned, before.core + 7000]);
});

test('linked: unknown key ignored, inputs not mutated', () => {
  const c = linkCfg();
  const groupSpend = { ...spent };
  const linked = { gone: { Fun: 3000 }, food: { Fun: 1000 } };
  const s = monthStatus(c, groupSpend, {}, linked);
  assert.equal(s.fun, 8000);
  assert.deepEqual(groupSpend, spent);
  assert.deepEqual(linked, { gone: { Fun: 3000 }, food: { Fun: 1000 } });
  assert.deepEqual(monthStatus(c, spent, {}, { gone: { Fun: 3000 } }), monthStatus(c, spent, {}));
});

test('linked: a cash split suggestion counts what is already linked', () => {
  assert.deepEqual(suggestSplit(linkCfg(), spent, {}, 9000, { gym: { Fun: 2000 } }).map((p) => [p.key, p.cents]), [['gym', 1000]]);
});

// budget 1000.00 = rent 500 (typed) + food 300 (record-fed) + fun 200; salary 2000.00
const verdictCfg = () => {
  const c = seed();
  c.income.netSalaryPerMonth = 200000;
  c.coreExpenses = [
    { key: 'rent', label: 'Rent', plan: 50000, source: 'manual' },
    { key: 'food', label: 'Food', plan: 30000, source: 'wallet:Groceries' },
  ];
  c.allocation.funGroups = ['Fun'];
  c.allocation.funPerMonth = 20000;
  return c;
};
const judge = (spend: Record<string, number>, { day = 15, current = true, cfg = verdictCfg(), typed = {} as Record<string, number> } = {}) =>
  monthVerdict(cfg, monthStatus(cfg, spend, typed), { day, total: 30, current });

test('verdict: unspent record-fed lines stay reserved and are released as the month runs out', () => {
  assert.equal(judge({}, { day: 1 }).total, 80000);
  assert.equal(judge({ Groceries: -100 }, { day: 20 }).total, 80000);
  assert.equal(judge({ Groceries: 6000 }, { day: 3 }).total, 50000 + 30000);
  assert.equal(judge({ Groceries: 6000 }, { day: 15 }).total, 50000 + 21000);
  assert.equal(judge({ Groceries: 6000 }, { day: 30 }).total, 56000);
  assert.equal(judge({ Groceries: 35000 }, { day: 15 }).total, 85000);
  assert.equal(judge({ Groceries: 6000 }, { day: 30, current: false }).total, 56000);
  assert.equal(judge({}, { current: false }).total, 50000);
});

test('verdict: a fed line outside the plan is not reserved', () => {
  const cfg = verdictCfg();
  cfg.coreExpenses[1]!.inPlan = false;
  assert.equal(judge({}, { cfg }).total, 50000);
});

test('verdict: levels', () => {
  assert.deepEqual(judge({ Groceries: 30000, Fun: 5000 }), { level: 'within', early: false, budget: 100000, total: 85000, projected: 90000, left: 15000, keep: 115000 });
  assert.equal(judge({ Groceries: 30000, Fun: 20001 }, { current: false, cfg: verdictCfg(), typed: { rent: 40000 } }).level, 'funOver');
  assert.equal(judge({ Groceries: 30000, Fun: 12000 }).level, 'heading');
  const over = judge({ Groceries: 30000, Fun: 15000, Gifts: 10000 });
  assert.deepEqual([over.level, over.total, over.projected, over.left], ['over', 105000, 120000, -5000]);
  assert.equal(judge({ Gifts: 200000 }).level, 'deficit');
  assert.equal(judge({ Gifts: 120000 }).level, 'over', 'exactly the salary is not a deficit');
  assert.equal(judge({ Gifts: 20000 }, { current: false, typed: { rent: 180000 } }).level, 'over');
  assert.equal(judge({ Fun: 10000 }, { current: false }).projected, 60000, 'no projection for past months');
});

test('verdict: income above the salary raises the budget, less income does not lower it', () => {
  const cfg = verdictCfg();
  const past = (received: number, gifts: number) => monthVerdict(cfg, monthStatus(cfg, { Gifts: gifts }, {}, {}, received), { day: 30, total: 30, current: false });
  assert.deepEqual([past(0, 60000).level, past(0, 60000).budget], ['over', 100000]);
  const extra = past(280000, 60000);
  assert.deepEqual([extra.level, extra.budget, extra.left, extra.keep], ['within', 180000, 70000, 170000]);
  assert.equal(past(280000, 140000).level, 'over', 'more than the plan and all the extra');
  assert.equal(past(280000, 240000).level, 'deficit');
  assert.deepEqual([past(90000, 0).budget, past(90000, 0).keep], [100000, 150000]);
  assert.equal(monthStatus(cfg, {}, {}, {}, 280000).leftOver, 280000 - 50000);
});

test('verdict: in days 1 to 5 a projected overshoot is only flagged', () => {
  const early = judge({ Fun: 5000 }, { day: 5 });
  assert.deepEqual([early.level, early.early], ['within', true]);
  const later = judge({ Fun: 6000 }, { day: 6 });
  assert.deepEqual([later.level, later.early], ['heading', false]);
});

test('verdict: no salary means no deficit, no budget means none', () => {
  const noSalary = verdictCfg();
  noSalary.income.netSalaryPerMonth = 0;
  assert.equal(judge({ Gifts: 500000 }, { cfg: noSalary }).level, 'over');
  const empty = verdictCfg();
  empty.coreExpenses = [];
  empty.allocation.funPerMonth = 0;
  const none = judge({ Fun: 500 }, { cfg: empty, day: 2 });
  assert.deepEqual([none.level, none.early], ['none', false]);
});

const limited = () => {
  const cfg = seedToConfig(JSON.parse(readFileSync(new URL('../../config/seed-config.example.json', import.meta.url), 'utf8')));
  cfg.caps = { ...cfg.caps, applyFrom: '2026-01-01', bufferMonth: '2026-03', takeoutPerMonth: 6000, kioskPerMonth: 0, groups: { Fun: 10000 } };
  return cfg;
};

test('group limits follow the same start and buffer month as the caps', () => {
  assert.deepEqual(capsFor('2026-02', limited()), { Fun: 10000, Takeout: 6000, Kiosk: 0 });
  assert.equal(capsFor('2026-03', limited()), null);
  assert.equal(capsFor('2025-12', limited()), null);
});

test('close limits: from 80%, over above 100%, none at a limit of 0', () => {
  const caps = capsFor('2026-02', limited());
  assert.deepEqual(closeLimits(caps, { Fun: 7999, Takeout: 4800, Kiosk: 500 }), [{ group: 'Takeout', cents: 4800, limit: 6000, over: false }]);
  assert.deepEqual(closeLimits(caps, { Fun: 10001, Takeout: 0 }), [{ group: 'Fun', cents: 10001, limit: 10000, over: true }]);
  assert.equal(closeLimits(caps, { Fun: 10000 })[0]!.over, false);
  assert.deepEqual(closeLimits(null, { Fun: 10001 }), []);
});

test('soFar: a line nobody entered has cost nothing yet, and the verdict still keeps its plan aside', () => {
  const st = monthStatus(real, {}, { rent: 40000 });
  const lines = soFar(st.lines);
  assert.ok(st.lines.some((l) => l.assumed && l.plan > 0));
  assert.equal(lines.reduce((s, l) => s + (l.actual ?? 0), 0), st.lines.filter((l) => !l.assumed).reduce((s, l) => s + (l.actual ?? 0), 0));
  const v = monthVerdict(real, st, { day: 1, total: 31, current: true });
  assert.ok(v.total >= st.lines.filter((l) => l.assumed).reduce((s, l) => s + l.plan, 0));
});
