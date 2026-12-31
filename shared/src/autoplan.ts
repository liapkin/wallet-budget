import { allocation, coreActuals, monthStatus, type Linked } from './budget.ts';
import { median } from './recurring.ts';
import type { Summary } from './summary.ts';
import { suggestPlan } from './tuning.ts';
import type { Config, PlanValues } from './types.ts';
import { yearlySetAside } from './yearly.ts';

type Cents = Record<string, number>;
export type PlanMonth = { month: string; groups: Cents; core: ReturnType<typeof coreActuals>; fun: number; unplanned: number; oneOff: number };
export type PlanData = { spend: Summary; typed: Record<string, Cents>; linked?: Record<string, Linked>; big?: Record<string, Cents> };

/** Complete months, oldest first: not the running one, and none before records are complete. */
export function recentMonths(cfg: Config, { spend, typed, linked, big }: PlanData, today: string): PlanMonth[] {
  return Object.keys(spend).filter((m) => m < today.slice(0, 7) && m >= (cfg.wallet.completeFrom ?? '')).sort().map((month) => {
    const groups = Object.fromEntries(Object.entries(spend[month]!).map(([g, c]) => [g, c.cents]));
    const { lines, fun, unplanned, oneOff } = monthStatus(cfg, groups, typed[month] ?? {}, linked?.[month], 0, big?.[month]);
    return { month, groups, core: lines, fun, unplanned, oneOff };
  });
}

/** `core` holds only the lines that change. */
export type Autoplan = PlanValues & {
  investing: number;
  usualFun: number;
  /** One-offs and yearly bills, a month. */
  sinkingNeed: number;
  /** What a usual month costs above the pay; negative when some is left. */
  gap: number;
};

const down = (cents: number): number => Math.floor(cents / 500) * 500;
const up = (cents: number): number => Math.ceil(cents / 500) * 500;
// a tenth less than usual each month: a plan far below real life is ignored
const stepDown = (plan: number, usual: number): number => (suggestPlan(plan, [usual, usual, usual]) === null || usual <= plan ? plan : Math.max(plan, down(usual * 0.9)));

/** Next month's plan from real life, always within the pay. Null when there is too little history or nothing to change. */
export function autoplan(cfg: Config, months: PlanMonth[]): Autoplan | null {
  const salary = cfg.income.netSalaryPerMonth;
  const last = months.slice(-3); // older months lag behind changed habits
  if (last.length < 3 || salary <= 0) return null;
  const usual = (pick: (m: PlanMonth) => number) => Math.max(0, Math.round(median(last.map(pick))));

  const core: Cents = {};
  let corePlan = 0;
  let coreUsual = 0;
  for (const l of cfg.coreExpenses.filter((x) => x.inPlan !== false)) {
    const actuals = last.flatMap((m) => m.core.filter((a) => a.key === l.key && !a.assumed && a.actual !== null).map((a) => a.actual!));
    const next = suggestPlan(l.plan, actuals);
    // costs paid in cash may have no record, so records never prove a plan too high
    if (next !== null && next > l.plan) core[l.key] = next;
    corePlan += core[l.key] ?? l.plan;
    coreUsual += actuals.length ? Math.round(median(actuals)) : l.plan;
  }

  // big purchases are rare, so they need the whole year
  const year = months.slice(-12);
  const oneOffs = year.reduce((s, m) => s + m.oneOff, 0) / year.length;
  const bills = yearlySetAside(cfg.yearlyBills ?? [], cfg.allocation.annualIrregulars ?? 0).monthCents;
  const sinkingPlan = cfg.allocation.goals.sinking.perMonth;
  const sinkingNeed = up(Math.max(bills, oneOffs));

  const room = Math.max(0, salary - corePlan);
  // savings first: fun gets what is left after them, never the other way round
  const reserved = Math.min(Math.max(up(bills), sinkingPlan), room);
  const usualFun = usual((m) => m.fun);
  const funPlan = cfg.allocation.funPerMonth;
  // half of the planned investing stays too, but it gives way before the present fun plan does
  const invest = Math.max(0, Math.min(Math.ceil(allocation(cfg).investing / 2), room - reserved - funPlan));
  const free = room - reserved - invest;
  const wanted = stepDown(funPlan, usualFun);
  const fun = wanted <= free ? wanted : Math.max(Math.min(funPlan, free), down(free));
  const saveable = room - fun - invest;
  const sinking = Math.min(Math.max(sinkingPlan, sinkingNeed), Math.max(Math.min(sinkingPlan, saveable), down(saveable)));
  // both limits sit inside fun, so they keep their usual share of it when it is cut short
  const cap = (plan: number, group: string) => {
    if (!fun) return plan; // a limit of 0 would mean no limit at all
    const spent = usual((m) => m.groups[group] ?? 0);
    const share = usualFun > 0 ? down((fun * spent) / usualFun) : fun;
    return Math.min(stepDown(plan, spent), Math.max(plan, share), fun);
  };
  const takeout = cap(cfg.caps.takeoutPerMonth, 'Takeout');
  const kiosk = cap(cfg.caps.kioskPerMonth, 'Kiosk');

  const same = !Object.keys(core).length && fun === funPlan && sinking === sinkingPlan
    && takeout === cfg.caps.takeoutPerMonth && kiosk === cfg.caps.kioskPerMonth;
  if (same) return null;
  const gap = Math.round(coreUsual + usualFun + usual((m) => m.unplanned) + Math.max(bills, oneOffs) - salary);
  return { core, fun, sinking, takeout, kiosk, investing: room - fun - sinking, usualFun, sinkingNeed, gap };
}

export function applyPlan(cfg: Config, p: PlanValues): Config {
  const next = structuredClone(cfg);
  for (const l of next.coreExpenses) l.plan = p.core[l.key] ?? l.plan;
  next.allocation.funPerMonth = p.fun;
  next.allocation.goals.sinking.perMonth = p.sinking;
  next.caps.takeoutPerMonth = p.takeout;
  next.caps.kioskPerMonth = p.kiosk;
  return next;
}
