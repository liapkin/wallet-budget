import { median } from './recurring.ts';

/** A new plan for a line whose recent months sit clearly away from it; null when the plan is fine. */
export function suggestPlan(planCents: number, actuals: number[]): number | null {
  if (actuals.length < 3) return null;
  const m = median(actuals);
  const off = Math.abs(m - planCents);
  if (off * 10 <= planCents || off <= 500) return null;
  const next = Math.max(0, Math.ceil(m / 500) * 500);
  return next === planCents ? null : next;
}
