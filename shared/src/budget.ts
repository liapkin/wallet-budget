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

// month is 'YYYY-MM'; caps.applyFrom is a date 'YYYY-MM-DD'
export function capsFor(month: string, cfg: Config): { Takeout: number; Kiosk: number } | null {
  const c = cfg.caps;
  if ((c.bufferMonth && month === c.bufferMonth) || month < c.applyFrom.slice(0, 7)) return null;
  return { Takeout: c.takeoutPerMonth, Kiosk: c.kioskPerMonth };
}

const walletGroups = (source: string): string[] | null => (source.startsWith('wallet:') ? source.slice(7).split('+') : null);

export function coreActuals(cfg: Config, groupSpend: Cents, typed: Cents) {
  return cfg.coreExpenses
    .filter((l) => l.standing !== false || typed[l.key] !== undefined)
    .map((l) => {
      const groups = walletGroups(l.source);
      const t = typed[l.key] as number | undefined;
      // a hand-entered line nobody has typed yet counts at its plan, so the month is not overstated until it is entered
      const assumed = !groups && t === undefined && l.inPlan !== false;
      const actual = groups ? groups.reduce((s, g) => s + (groupSpend[g] ?? 0), t ?? 0) : (t ?? (assumed ? l.plan : null));
      return { key: l.key, label: l.label, plan: l.plan, wallet: !!groups, actual, assumed };
    });
}

/** Cash-paid lines fed by Wallet records; only those pick up what a split writes. */
export const cashLines = (cfg: Config) => cfg.coreExpenses.filter((l) => l.cash && walletGroups(l.source));

/** What a cash withdrawal most likely pays: each cash line's unpaid part, in line order. */
export function suggestSplit(cfg: Config, groupSpend: Cents, typed: Cents, cents: number) {
  const actuals = coreActuals(cfg, groupSpend, typed);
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

export function monthStatus(cfg: Config, groupSpend: Cents, typed: Cents) {
  const a = cfg.allocation;
  const lines = coreActuals(cfg, groupSpend, typed);
  const sum = (gs: string[]) => gs.reduce((s, g) => s + (groupSpend[g] ?? 0), 0);
  const skip = plannedGroups(cfg);
  const fun = sum(a.funGroups);
  const unplanned = sum(Object.keys(groupSpend).filter((g) => !skip.has(g)));
  const core = lines.reduce((s, l) => s + (l.actual ?? 0), 0);
  const investingSoFar = cfg.income.netSalaryPerMonth - core - fun - unplanned - a.goals.sinking.perMonth;
  return { lines, core, fun, unplanned, investingSoFar };
}
