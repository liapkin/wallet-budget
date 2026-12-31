import { median } from './recurring.ts';

export type Payment = { day: string; cents: number };
/** `won`: null while the week runs and the target still holds. */
export type ChallengeWeek = { from: string; count: number; cents: number; target: number; won: boolean | null };
export type ChallengeStatus = { weeks: ChallengeWeek[]; wins: number; streak: number; savedCents: number };

const BASE = 8;
const addDays = (day: string, n: number): string => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
const mondayOf = (day: string): string => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));

/** The day a challenge started on `day` begins: only whole weeks are fair. */
export const firstMonday = (day: string): string => (mondayOf(day) === day ? day : addDays(mondayOf(day), 7));

/** Each week from `since` (a Monday) to today against one order fewer than usual. */
export function challengeStatus(payments: Payment[], since: string, today: string): ChallengeStatus {
  const sums = new Map<string, { count: number; cents: number }>();
  for (const p of payments) {
    const week = sums.get(mondayOf(p.day)) ?? { count: 0, cents: 0 };
    week.count++;
    week.cents += p.cents;
    sums.set(mondayOf(p.day), week);
  }
  const first = [...sums.keys()].sort()[0];
  const at = (from: string) => sums.get(from) ?? { count: 0, cents: 0 };
  const weeks: ChallengeWeek[] = [];
  let [wins, streak, savedCents] = [0, 0, 0];
  for (let from = since; from <= today; from = addDays(from, 7)) {
    const before = Array.from({ length: BASE }, (_, i) => addDays(from, -7 * (i + 1))).filter((w) => first !== undefined && w >= first).map(at);
    const target = before.length ? Math.max(1, Math.floor(median(before.map((w) => w.count))) - 1) : 1;
    const { count, cents } = at(from);
    const won = count > target ? false : addDays(from, 7) <= today ? true : null;
    if (won) {
      wins++;
      savedCents += before.length ? Math.max(0, Math.round(median(before.map((w) => w.cents))) - cents) : 0;
    }
    if (won !== null) streak = won ? streak + 1 : 0;
    weeks.push({ from, count, cents, target, won });
  }
  return { weeks, wins, streak, savedCents };
}
