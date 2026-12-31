import { projectMonthEnd } from './analysis.ts';
import type { Config, Goal } from './types.ts';

type Cents = Record<string, number>;

export const coreLines = (cfg: Config) => cfg.coreExpenses.filter((l) => l.inPlan !== false);
export const corePlan = (cfg: Config): number => coreLines(cfg).reduce((a, l) => a + l.plan, 0);

export function allocation(cfg: Config) {
  const { funPerMonth: fun, goals } = cfg.allocation;
  const sinking = goals.sinking.perMonth;
  const salary = cfg.income.netSalaryPerMonth;
  const core = corePlan(cfg);
  return { salary, core, fun, sinking, investing: salary - core - fun - sinking };
}

export function annualInvesting(cfg: Config): number {
  const bonuses = Object.values(cfg.income.bonusMonths).reduce((a, b) => a + b, 0);
  return allocation(cfg).investing * 12 + (cfg.income.bonusesGoToInvesting ? Math.round(cfg.income.netSalaryPerMonth * bonuses) : 0);
}

export const savingsAccounts = (cfg: Config): string[] => [...new Set(Object.values(cfg.allocation.goals).flatMap((g) => g.accounts))];

export function savings(cfg: Config, balances: Cents) {
  const a = cfg.allocation;
  const sum = (names: string[]) => names.reduce((s, n) => s + (balances[n] ?? 0), 0);
  const goal = (g: Goal) => ({ have: sum(g.accounts), target: g.target });
  const accounts = savingsAccounts(cfg);
  const total = !accounts.length && !a.cashSavings ? a.bankSavings : sum(accounts) + a.cashSavings;
  return { total, emergency: goal(a.goals.emergency), sinking: goal(a.goals.sinking) };
}

export type Caps = Record<string, number> & { Takeout: number; Kiosk: number };

// month is 'YYYY-MM'; caps.applyFrom is a date 'YYYY-MM-DD'
export function capsFor(month: string, cfg: Config): Caps | null {
  const c = cfg.caps;
  if ((c.bufferMonth && month === c.bufferMonth) || month < c.applyFrom.slice(0, 7)) return null;
  return { ...c.groups, Takeout: c.takeoutPerMonth, Kiosk: c.kioskPerMonth } as Caps;
}

export type CloseLimit = { group: string; cents: number; limit: number; over: boolean };

/** Limits at 80% or more. */
export const closeLimits = (caps: Caps | null, groupSpend: Cents): CloseLimit[] =>
  Object.entries(caps ?? {}).flatMap(([group, limit]) => {
    const cents = groupSpend[group] ?? 0;
    return limit > 0 && cents * 5 >= limit * 4 ? [{ group, cents, limit, over: cents > limit }] : [];
  });

export const walletGroups = (source: string): string[] | null => (source.startsWith('wallet:') ? source.slice(7).split('+') : null);

/** One month's linked records: line key → group → cents spent. A linked record counts only in its line. */
export type Linked = Record<string, Record<string, number>>;

// group spend left once the linked records are taken out; a group that was never counted stays absent
function unlinked(cfg: Config, groupSpend: Cents, linked: Linked): Cents {
  const left = { ...groupSpend };
  for (const { key } of cfg.coreExpenses) {
    for (const [g, cents] of Object.entries(linked[key] ?? {})) if (Object.hasOwn(left, g)) left[g]! -= cents;
  }
  return left;
}

// a non-standing line shows only in months where something is entered or linked
const shownLines = (cfg: Config, typed: Cents, linked: Linked) =>
  cfg.coreExpenses.filter((l) => l.standing !== false || typed[l.key] !== undefined || linked[l.key] !== undefined);

/** Fun groups without those feeding a shown core line, whose spend already counts in core. */
export function funGroups(cfg: Config, typed: Cents = {}, linked: Linked = {}): string[] {
  const fed = new Set(shownLines(cfg, typed, linked).flatMap((l) => walletGroups(l.source) ?? []));
  return cfg.allocation.funGroups.filter((g) => !fed.has(g));
}

export function coreActuals(cfg: Config, groupSpend: Cents, typed: Cents, linked: Linked = {}) {
  const spend = unlinked(cfg, groupSpend, linked);
  return shownLines(cfg, typed, linked)
    .map((l) => {
      const groups = walletGroups(l.source);
      const t = typed[l.key] as number | undefined;
      const links = linked[l.key];
      const sum = Object.values(links ?? {}).reduce((a, c) => a + c, 0);
      // a hand-entered line nobody has typed yet counts at its plan, so the month is not overstated until it is entered
      const assumed = !groups && t === undefined && !links && l.inPlan !== false;
      const own = groups ? groups.reduce((s, g) => s + (spend[g] ?? 0), t ?? 0) : (t ?? (assumed ? l.plan : null));
      // on a hand-entered line the real payments replace the typed or assumed amount; on a fed line the typed part is extra cash
      const actual = !links ? own : groups ? (own ?? 0) + sum : sum;
      return { key: l.key, label: l.label, plan: l.plan, wallet: !!groups, actual, assumed, linked: sum };
    });
}

/** While the month runs, a line nobody has entered yet has cost nothing; monthVerdict still keeps its plan aside. */
export const soFar = (lines: ReturnType<typeof coreActuals>) => lines.map((l) => (l.assumed ? { ...l, actual: 0 } : l));

/** Cash-paid lines fed by Wallet records; only those pick up what a split writes. */
export const cashLines = (cfg: Config) => cfg.coreExpenses.filter((l) => l.cash && walletGroups(l.source));

/** What a cash withdrawal most likely pays: each cash line's unpaid part, in line order. */
export function suggestSplit(cfg: Config, groupSpend: Cents, typed: Cents, cents: number, linked: Linked = {}) {
  const actuals = coreActuals(cfg, groupSpend, typed, linked);
  let left = cents;
  return cashLines(cfg).map((l) => {
    const a = actuals.find((x) => x.key === l.key);
    // absent = a non-standing line with nothing typed: not expected this month
    const part = a ? Math.max(0, Math.min(l.plan - (a.actual ?? 0), left)) : 0;
    left -= part;
    return { key: l.key, label: l.label, cents: part };
  });
}

/** Groups accounted for by the plan (core-fed, fun, covered by core) or not spending at all; spend anywhere else is unplanned. */
export function plannedGroups(cfg: Config): Set<string> {
  const a = cfg.allocation;
  const fed = cfg.coreExpenses.flatMap((l) => walletGroups(l.source) ?? []);
  return new Set([...fed, ...a.funGroups, ...a.coveredByCoreGroups, ...cfg.wallet.excludedGroups, 'Income']);
}

/** Months until a goal is met at its monthly cap; null when there is no cap. */
export const goalEta = (gap: number, perMonth: number): number | null => (perMonth <= 0 ? null : gap <= 0 ? 0 : Math.ceil(gap / perMonth));

/** `received`: income that arrived in the month. `big`: one-off purchases by group; the sinking fund pays those, so they are in neither fun nor unplanned. */
export function monthStatus(cfg: Config, groupSpend: Cents, typed: Cents, linked: Linked = {}, received = 0, big: Cents = {}) {
  const lines = coreActuals(cfg, groupSpend, typed, linked);
  const spend = unlinked(cfg, groupSpend, linked);
  const sum = (gs: string[]) => gs.reduce((s, g) => s + (spend[g] ?? 0), 0);
  const skip = plannedGroups(cfg);
  const funs = funGroups(cfg, typed, linked);
  const others = Object.keys(spend).filter((g) => !skip.has(g));
  const bigIn = (gs: string[]) => gs.reduce((s, g) => s + (big[g] ?? 0), 0);
  const fun = sum(funs) - bigIn(funs);
  const unplanned = sum(others) - bigIn(others);
  const oneOff = bigIn([...funs, ...others]);
  const core = lines.reduce((s, l) => s + (l.actual ?? 0), 0);
  // overtime and bonuses raise the month; less than the salary may only mean that part of it lands in another month
  const salary = cfg.income.netSalaryPerMonth;
  const extra = salary > 0 ? Math.max(0, received - salary) : 0;
  const income = salary + extra;
  return { lines, core, fun, unplanned, oneOff, extra, income, leftOver: income - core - fun - unplanned };
}

export type Level = 'within' | 'funOver' | 'heading' | 'over' | 'deficit' | 'none';

/** The whole month judged against the plan plus any extra income, then against the income. */
export function monthVerdict(cfg: Config, st: ReturnType<typeof monthStatus>, { day, total, current }: { day: number; total: number; current: boolean }) {
  const { core, fun } = allocation(cfg);
  const plan = core + fun;
  const budget = plan > 0 ? plan + st.extra : 0;
  const planned = new Set(coreLines(cfg).map((l) => l.key));
  // while the month runs, what a record-fed line has not spent yet stays reserved, and is released as the days pass
  const coreExpected = !current
    ? st.core
    : st.lines.reduce((s, l) => {
        const actual = l.actual ?? 0;
        if (!l.wallet || !planned.has(l.key) || actual >= l.plan) return s + actual;
        return s + (actual <= 0 ? l.plan : Math.min(l.plan, actual + Math.round((l.plan * (total - day)) / total)));
      }, 0);
  const spent = coreExpected + st.fun + st.unplanned;
  // only fun is projected: unplanned spend is one-off
  const projected = current ? spent - st.fun + projectMonthEnd(st.fun, day, total) : spent;
  // a projection from a few days is too noisy to call
  const noisy = current && day <= 5;
  const level: Level =
    st.income > 0 && spent > st.income ? 'deficit'
    : budget <= 0 ? 'none'
    : spent > budget ? 'over'
    : projected > budget && !noisy ? 'heading'
    : st.fun > fun ? 'funOver'
    : 'within';
  const early = noisy && budget > 0 && spent <= budget && projected > budget;
  return { level, early, budget, total: spent, projected, left: budget - spent, keep: st.income - spent };
}
