import { merchantOf } from './insights.ts';
import { athensDay } from './month.ts';

export type RecurringRow = { note: string; grp: string; amountCents: number; dateUtc: string };
export type RecurringItem = {
  merchant: string; note: string; group: string; cents: number; lastDay: string; nextDay: string; count: number;
  rise: { fromCents: number; toCents: number } | null;
};

type Payment = { day: string; cents: number; note: string; grp: string };

export const daysBetween = (a: string, b: string): number => (Date.parse(b) - Date.parse(a)) / 86_400_000;

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};

function qualifies(run: Payment[]): boolean {
  const m = median(run.map((p) => p.cents));
  return run.every((p, i) => {
    const gap = i ? daysBetween(run[i - 1]!.day, p.day) : 30;
    return gap >= 25 && gap <= 36 && Math.abs(p.cents - m) * 2 <= m;
  });
}

// the run's usual day of month, placed nearest to one month after the last payment
function nextDayOf(run: Payment[]): string {
  const doms = run.map((p) => Number(p.day.slice(8))).reverse(); // latest first, so it wins ties
  const times = (d: number) => doms.filter((x) => x === d).length;
  const usual = doms.reduce((best, d) => (times(d) > times(best) ? d : best));
  const [y, m, d] = run.at(-1)!.day.split('-').map(Number) as [number, number, number];
  // offset in months from the last payment's month, day clamped to month end
  const at = (offset: number, dom: number) => Date.UTC(y, m - 1 + offset, Math.min(dom, new Date(Date.UTC(y, m + offset, 0)).getUTCDate()));
  const target = at(1, d);
  const [next] = [0, 1, 2].map((o) => at(o, usual)).sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
  return new Date(next!).toISOString().slice(0, 10);
}

/** Monthly payments still running. Rows must already be spend without duplicates. */
export function recurring(rows: RecurringRow[], todayIsoDay: string): RecurringItem[] {
  const merchants = new Map<string, Payment[]>();
  for (const r of rows) {
    const merchant = merchantOf(r.note);
    if (!merchant || r.amountCents >= 0) continue;
    const list = merchants.get(merchant) ?? [];
    list.push({ day: athensDay(r.dateUtc), cents: -r.amountCents, note: r.note, grp: r.grp });
    merchants.set(merchant, list);
  }
  const items: RecurringItem[] = [];
  for (const [merchant, all] of merchants) {
    all.sort((a, b) => a.day.localeCompare(b.day));
    const last = all.at(-1)!;
    if (daysBetween(last.day, todayIsoDay) >= 45) continue;
    // longest qualifying run that ends at the latest payment
    let run: Payment[] | undefined;
    for (let start = 0; !run && start <= all.length - 3; start++) {
      const tail = all.slice(start);
      if (qualifies(tail)) run = tail;
    }
    if (!run) continue;
    const earlier = run.slice(0, -1).map((p) => p.cents);
    const usual = median(earlier);
    const rose = earlier.every((c) => Math.abs(c - usual) * 100 <= usual) && last.cents * 100 > usual * 102;
    items.push({
      merchant, note: last.note, group: last.grp, cents: last.cents, lastDay: last.day, nextDay: nextDayOf(run), count: run.length,
      rise: rose ? { fromCents: Math.round(usual), toCents: last.cents } : null,
    });
  }
  return items.sort((a, b) => a.nextDay.localeCompare(b.nextDay) || a.merchant.localeCompare(b.merchant));
}

export const recurringTotal = (items: RecurringItem[]): number => items.reduce((sum, i) => sum + i.cents, 0);
