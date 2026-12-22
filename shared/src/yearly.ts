import { merchantOf } from './insights.ts';
import { athensDay } from './month.ts';
import { daysBetween, type RecurringItem, type RecurringRow } from './recurring.ts';
import type { YearlyBill } from './types.ts';

/** 'YYYY-MM-DD' for a 1-based month (overflow rolls the year), day clamped to month end. */
export const clampedDay = (year: number, month: number, day: number): string =>
  new Date(Date.UTC(year, month - 1, Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate()))).toISOString().slice(0, 10);

export function nextYearly(bills: YearlyBill[], today: string): (YearlyBill & { nextDay: string })[] {
  const year = Number(today.slice(0, 4));
  return bills
    .map((b) => {
      const thisYear = clampedDay(year, b.month, b.day);
      return { ...b, nextDay: thisYear >= today ? thisYear : clampedDay(year + 1, b.month, b.day) };
    })
    .sort((a, b) => a.nextDay.localeCompare(b.nextDay));
}

/** Spend that looks yearly. Rows must already be spend without duplicates. */
export function suggestYearly(rows: RecurringRow[], monthly: RecurringItem[], bills: YearlyBill[], today: string): YearlyBill[] {
  const known = new Set([...monthly.map((i) => i.merchant), ...bills.map((b) => merchantOf(b.label))]);
  const merchants = new Map<string, { day: string; cents: number; note: string }[]>();
  for (const r of rows) {
    const merchant = merchantOf(r.note);
    if (!merchant || r.amountCents >= 0 || known.has(merchant)) continue;
    const list = merchants.get(merchant) ?? [];
    list.push({ day: athensDay(r.dateUtc), cents: -r.amountCents, note: r.note });
    merchants.set(merchant, list);
  }
  const found: YearlyBill[] = [];
  for (const all of merchants.values()) {
    all.sort((a, b) => a.day.localeCompare(b.day));
    const last = all.at(-1)!;
    // a shop visited often has some pair a year apart by chance
    if (daysBetween(last.day, today) >= 380 || all.filter((p) => daysBetween(p.day, today) <= 380).length > 4) continue;
    const yearAgo = all.some((p) => {
      const gap = daysBetween(p.day, last.day);
      const mid = (p.cents + last.cents) / 2;
      return gap >= 350 && gap <= 380 && Math.abs(last.cents - mid) * 2 <= mid;
    });
    if (yearAgo) found.push({ label: last.note, cents: last.cents, month: Number(last.day.slice(5, 7)), day: Number(last.day.slice(8)) });
  }
  return found;
}

export function yearlySetAside(bills: YearlyBill[], annualIrregularsCents: number): { yearCents: number; monthCents: number } {
  const yearCents = bills.reduce((sum, b) => sum + b.cents, annualIrregularsCents);
  return { yearCents, monthCents: Math.ceil(yearCents / 12) };
}
