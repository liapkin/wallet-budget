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
const dayOf = (i: Income) => Number(i.day.slice(8));
const yearMonth = (day: string) => day.split('-').map(Number) as [number, number, number];

/** Days apart in the monthly cycle: the 31st and the 1st are neighbours. */
const cycleGap = (a: number, b: number) => Math.min(Math.abs(a - b), 31 - Math.abs(a - b));

const sortedNums = (xs: number[]) => [...xs].sort((a, b) => a - b);

/**
 * The usual paydays: pay around the same day in at least 2 of the 3 complete months before today's.
 * Back pay, overtime and bonuses land in the same deposits, so the amounts are made to add up to the net salary.
 */
export function paydays(incomes: Income[], salaryCents: number, today: string): Payday[] {
  const [y, m] = yearMonth(today);
  const from = clampedDay(y, m - 3, 1);
  const to = clampedDay(y, m, 5); // last month's pay can slip into the first days of this one
  const groups: Income[][] = [];
  for (const i of incomes) {
    if (i.day < from || i.day > to || i.day > today || i.cents <= 0 || i.cents * 5 < salaryCents) continue;
    const near = groups.find((g) => g.some((o) => cycleGap(dayOf(o), dayOf(i)) <= 5));
    if (near) near.push(i);
    else groups.push([i]);
  }
  const usual = groups
    .filter((g) => new Set(g.map((i) => i.day.slice(0, 7))).size >= 2)
    .map((g) => {
      const wraps = g.some((i) => dayOf(i) > 20);
      // the later middle day, as weekends move pay earlier; the lower middle amount, as extras only add
      const day = sortedNums(g.map((i) => (wraps && dayOf(i) <= 10 ? dayOf(i) + 31 : dayOf(i))))[Math.floor(g.length / 2)]!;
      return { day: day > 31 ? day - 31 : day, cents: sortedNums(g.map((i) => i.cents))[Math.floor((g.length - 1) / 2)]! };
    });
  if (!usual.length) return salaryCents ? [{ day: 31, cents: salaryCents }] : [];
  const main = usual.reduce((a, b) => (b.cents > a.cents ? b : a));
  const rest = salaryCents - usual.reduce((sum, p) => sum + (p === main ? 0 : p.cents), 0);
  if (rest > 0) main.cents = rest;
  return usual.sort((a, b) => a.day - b.day);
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
    const monthKey = clampedDay(year, month + offset, 1).slice(0, 7);
    const isExtra = (cents: number) => cents * 5 >= salaryCents;
    let extraPaid = false;
    const sorted = [...paydays].sort((a, b) => a.day - b.day);
    sorted.forEach((p, k) => {
      const due = clampedDay(year, month + offset, p.day);
      // the closest amount, so a bonus paid the same week is not taken for the salary
      const hit = unused
        .filter((i) => i.cents * 2 >= p.cents && Math.abs(daysBetween(i.day, due)) <= 5)
        .sort((a, b) => Math.abs(a.cents - p.cents) - Math.abs(b.cents - p.cents))[0];
      if (hit) {
        unused.splice(unused.indexOf(hit), 1);
        extraPaid ||= hit.day.startsWith(monthKey) && isExtra(hit.cents - p.cents);
      }
      if (!hit && due >= addDays(today, -5)) add(due > today ? due : tomorrow, 'Salary', p.cents, 'income');
      // the bonus can arrive on its own day or inside a salary, and be smaller than planned
      const paid = extraPaid || unused.some((i) => i.day.startsWith(monthKey) && isExtra(i.cents));
      if (bonus && !paid && k === sorted.length - 1 && due > today) add(due, 'Bonus', bonus, 'income');
    });
  }

  for (const b of bills) {
    const [y, m, d] = yearMonth(b.nextDay);
    // a late bill can be months behind, so it needs more steps to pass the horizon
    for (let offset = 0; offset <= months + 6; offset += b.everyMonths ?? 1) {
      const due = clampedDay(y, m + offset, d);
      // a first payment a few days overdue is still expected; a late one was skipped
      if ((!offset && !b.late) || due > today) add(due > today ? due : tomorrow, b.note, -b.cents, 'bill');
    }
  }

  for (const b of yearly) {
    for (let y = year; y <= Number(end.slice(0, 4)); y++) {
      const due = clampedDay(y, b.month, b.day);
      if (due >= today) add(due > today ? due : tomorrow, b.label, -b.cents, 'yearly');
    }
  }

  return summarise({ today, balanceCents, events, perDayCents: Math.round((usualMonthlyCents * 12) / 365), horizon });
}

function summarise({ today, balanceCents, events, perDayCents, horizon }: {
  today: string; balanceCents: number; events: ForecastEvent[]; perDayCents: number; horizon: number;
}): Forecast {
  events.sort((a, b) => a.day.localeCompare(b.day));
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

export type WhatIf = {
  billChanges: { label: string; deltaCents: number }[]; // label of a monthly bill event
  cancelled: string[]; // labels of bills, monthly or yearly
  saveMoreCents: number; // extra a month, gone on the first of each following month
};

/** The same forecast with bills changed or dropped and more put aside. Runs in the browser. */
export function whatIf(f: Forecast, { billChanges, cancelled, saveMoreCents }: WhatIf): Forecast {
  const start = f.days[0]!;
  const events = f.events
    .filter((e) => e.kind === 'income' || !cancelled.includes(e.label))
    .map((e) => {
      const change = e.kind === 'bill' && billChanges.find((c) => c.label === e.label);
      return change ? { ...e, cents: 0 - Math.max(0, change.deltaCents - e.cents) } : e;
    });
  if (saveMoreCents > 0) {
    for (const { day } of f.days.slice(1)) if (day.endsWith('-01')) events.push({ day, label: 'Extra saving', cents: -saveMoreCents, kind: 'bill' });
  }
  return summarise({ today: start.day, balanceCents: start.cents, events, perDayCents: f.perDayCents, horizon: f.days.length - 1 });
}

/** The days money has to last: up to the next payday, or the whole horizon without one. */
export const beforePayday = ({ days, nextPayday }: Pick<Forecast, 'days' | 'nextPayday'>) =>
  nextPayday ? days.filter((d) => d.day < nextPayday) : days;
