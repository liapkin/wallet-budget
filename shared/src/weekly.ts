import type { Level } from './budget.ts';
import { athensDay, athensLocalToUtc } from './month.ts';

/** Next Sunday 18:00 Athens strictly after now, UTC ms. */
export function nextWeeklyAt(nowIso: string): number {
  const [y, m, d] = athensDay(nowIso).split('-').map(Number) as [number, number, number];
  const sunday = d + ((7 - new Date(Date.UTC(y, m - 1, d)).getUTCDay()) % 7);
  const at = (day: number) => Date.parse(athensLocalToUtc(y, m, day, 18, 0, 0));
  const t = at(sunday);
  return t > Date.parse(nowIso) ? t : at(sunday + 7);
}

/** A summary time passed since the last check and is at most 12 hours old. */
export function weeklyDue(sinceIso: string, nowIso: string): boolean {
  const now = Date.parse(nowIso);
  // -1: exactly 12 hours old still counts
  const from = Math.max(Date.parse(sinceIso), now - 12 * 3_600_000 - 1);
  return nextWeeklyAt(new Date(from).toISOString()) <= now;
}

const BUDGET: Record<Level, string> = {
  within: "You're within budget.",
  funOver: 'Within budget, but fun money is over.',
  heading: 'On track to go over budget.',
  over: "You're over budget.",
  deficit: 'This month costs more than you earn.',
  none: '',
};

// shown on a lock screen: no amounts, merchants or group names
export function billsText({ billsTomorrow, yearlyInWeek }: { billsTomorrow: number; yearlyInWeek: number }): string {
  return [
    billsTomorrow ? `${billsTomorrow} ${billsTomorrow === 1 ? 'bill is' : 'bills are'} due tomorrow.` : '',
    yearlyInWeek ? `${yearlyInWeek} yearly ${yearlyInWeek === 1 ? 'bill is' : 'bills are'} due in a week.` : '',
  ].filter(Boolean).join(' ');
}

// same rule: it is shown on a lock screen
export function weeklyText({ budget, billsDue, notices }: { budget: Level; billsDue: number; notices: number }): { title: string; body: string } {
  const bills = billsDue ? `${billsDue} ${billsDue === 1 ? 'bill' : 'bills'} due this week.` : 'No bills due this week.';
  const pip = notices > 0 ? `Pip has ${notices} ${notices === 1 ? 'thing' : 'things'} to show you.` : '';
  return { title: 'Your week', body: [BUDGET[budget], bills, pip].filter(Boolean).join(' ') };
}
