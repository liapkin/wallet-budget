import { daysBetween, median, type RecurringItem } from './recurring.ts';
import type { YearlyBill } from './types.ts';
import { clampedDay } from './yearly.ts';

export type Payday = { day: number; cents: number };
export type ForecastEvent = { day: string; label: string; cents: number; kind: 'income' | 'bill' | 'yearly' };
export type Forecast = {
  days: { day: string; cents: number }[];
  events: ForecastEvent[];
  perDayCents: number;
  nextPayday: string | null;
  safeCents: number;
  lowest: { day: string; cents: number };
  belowZeroDay: string | null;
};

type Income = { day: string; cents: number };

const addDays = (day: string, n: number): string => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
const yearMonth = (day: string) => day.split('-').map(Number) as [number, number, number];

/** The usual paydays, from the 3 complete months before today's. */
export function paydays(incomes: Income[], salaryCents: number, today: string): Payday[] {
  const [y, m] = yearMonth(today);
  const months = [1, 2, 3].map((back) => {
    const month = clampedDay(y, m - back, 1).slice(0, 7);
    return incomes.filter((i) => i.day.startsWith(month) && i.cents > 0 && i.cents * 5 >= salaryCents);
  });
  // the fewest payments in any month, so a one-off does not become a payday
  const count = Math.min(...months.map((list) => list.length));
  if (!count) return salaryCents ? [{ day: 31, cents: salaryCents }] : [];
  const kept = months.map((list) => [...list].sort((a, b) => b.cents - a.cents).slice(0, count).sort((a, b) => a.day.localeCompare(b.day)));
  return Array.from({ length: count }, (_, k) => ({
    day: median(kept.map((list) => Number(list[k]!.day.slice(8)))),
    cents: median(kept.map((list) => list[k]!.cents)),
  }));
}

export const usualMonthly = (monthTotals: number[]): number => (monthTotals.length ? Math.max(0, Math.round(median(monthTotals))) : 0);

export function forecast({ today, balanceCents, paydays, bonusMonths, salaryCents, bills, yearly, usualMonthlyCents, recentIncome, horizon = 90 }: {
  today: string;
  balanceCents: number;
  paydays: Payday[];
  bonusMonths: Record<string, number>;
  salaryCents: number;
  bills: RecurringItem[];
  yearly: YearlyBill[];
  usualMonthlyCents: number;
  /** Income of about the last 40 days, by the day it arrived. */
  recentIncome: Income[];
  horizon?: number;
}): Forecast {
  const [year, month] = yearMonth(today);
  const tomorrow = addDays(today, 1);
  const end = addDays(today, horizon);
  const months = Math.ceil(horizon / 28) + 1;
  const events: ForecastEvent[] = [];
  const add = (day: string, label: string, cents: number, kind: ForecastEvent['kind']) => {
    if (day <= end) events.push({ day, label, cents, kind });
  };

  const unused = [...recentIncome];
  // from last month to next: pay for the 1st can land on the 30th, and pay due on the 30th on the 2nd
  for (let offset = -1; offset <= months; offset++) {
    const name = new Date(Date.UTC(year, month - 1 + offset)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }).toLowerCase();
    const bonus = Math.round((bonusMonths[name] ?? 0) * salaryCents);
    const sorted = [...paydays].sort((a, b) => a.day - b.day);
    sorted.forEach((p, k) => {
      const due = clampedDay(year, month + offset, p.day);
      const hit = unused.findIndex((i) => i.cents * 2 >= p.cents && Math.abs(daysBetween(i.day, due)) <= 5);
      if (hit >= 0) {
        unused.splice(hit, 1);
        return;
      }
      if (due < addDays(today, -5)) return;
      add(due > today ? due : tomorrow, 'Salary', p.cents, 'income');
      if (bonus && k === sorted.length - 1 && due > today) add(due, 'Bonus', bonus, 'income');
    });
  }

  for (const b of bills) {
    const [y, m, d] = yearMonth(b.nextDay);
    for (let offset = 0; offset <= months; offset++) {
      const due = clampedDay(y, m + offset, d);
      // an overdue first payment is still expected; later ones already in the past are not
      if (!offset || due > today) add(due > today ? due : tomorrow, b.note, -b.cents, 'bill');
    }
  }

  for (const b of yearly) {
    for (let y = year; y <= Number(end.slice(0, 4)); y++) {
      const due = clampedDay(y, b.month, b.day);
      if (due >= today) add(due > today ? due : tomorrow, b.label, -b.cents, 'yearly');
    }
  }

  events.sort((a, b) => a.day.localeCompare(b.day));
  const perDayCents = Math.round((usualMonthlyCents * 12) / 365);
  const days = [{ day: today, cents: balanceCents }];
  let cents = balanceCents;
  for (let n = 1; n <= horizon; n++) {
    const day = addDays(today, n);
    cents += events.reduce((sum, e) => (e.day === day ? sum + e.cents : sum), 0) - perDayCents;
    days.push({ day, cents });
  }

  const nextPayday = events.find((e) => e.kind === 'income')?.day ?? null;
  const before = beforePayday({ days, nextPayday });
  return {
    days,
    events,
    perDayCents,
    nextPayday,
    safeCents: Math.max(0, Math.min(...before.map((d) => d.cents))),
    lowest: days.reduce((low, d) => (d.cents < low.cents ? d : low)),
    belowZeroDay: before.find((d) => d.cents < 0)?.day ?? null,
  };
}

/** The days money has to last: up to the next payday, or the whole horizon without one. */
export const beforePayday = ({ days, nextPayday }: Pick<Forecast, 'days' | 'nextPayday'>) =>
  nextPayday ? days.filter((d) => d.day < nextPayday) : days;
