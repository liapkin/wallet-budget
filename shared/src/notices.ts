import type { CloseLimit } from './budget.ts';
import { merchantOf } from './insights.ts';
import { athensDay } from './month.ts';
import { daysBetween, median, type RecurringItem } from './recurring.ts';

export type Notice = {
  key: string; kind: 'short' | 'twice' | 'limit' | 'missing' | 'rise' | 'large' | 'new' | 'hot' | 'yearly' | 'recap' | 'count';
  label: string; cents: number | null; refCents: number | null; day: string | null; group: string | null; month: string;
};

type Row = { id: number; account: string; note: string; grp: string; amountCents: number; dateUtc: string };

type Input = {
  today: string;
  salaryCents: number;
  belowZeroDay: string | null;
  recurring: RecurringItem[];
  yearly: { label: string; cents: number; nextDay: string }[];
  rows: Row[]; // spend, no duplicates, about the last 7 months
  hot: Record<string, { cents: number; avgCents: number }>; // trendToDay of the current month
  limits: CloseLimit[]; // closeLimits of the current month
  hasLastMonth: boolean;
  cashCountedOn: string | null; // Athens day of the last cash count
  dismissed: Set<string>;
};

const shiftMonths = (day: string, months: number): string => {
  const d = new Date(day);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};

/** What is worth telling today, most urgent first, at most 5. */
export function notices(input: Input): Notice[] {
  const { today, salaryCents, belowZeroDay, recurring, hot } = input;
  const out: Notice[] = [];
  const add = (kind: Notice['kind'], key: string, n: Partial<Notice>) => {
    out.push({ key, kind, label: '', cents: null, refCents: null, day: null, group: null, month: (n.day ?? today).slice(0, 7), ...n });
  };
  // oldest first; refunds are not payments
  const rows = input.rows
    .filter((r) => r.amountCents < 0)
    .map((r) => ({ ...r, cents: -r.amountCents, day: athensDay(r.dateUtc), merchant: merchantOf(r.note) }))
    .sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
  const recent = (day: string) => daysBetween(day, today) < 14;

  if (belowZeroDay) add('short', `short:${today.slice(0, 7)}`, { day: belowZeroDay });

  const pairs: [(typeof rows)[number], (typeof rows)[number]][] = [];
  rows.forEach((b, j) => {
    for (let i = j - 1; i >= 0 && daysBetween(rows[i]!.day, b.day) <= 1; i--) {
      const a = rows[i]!;
      if (b.merchant && a.merchant === b.merchant && a.account === b.account && a.cents === b.cents) pairs.push([a, b]);
    }
  });
  // a merchant that was charged like this before does it normally, e.g. bus tickets
  const usual = new Set(pairs.filter(([, b]) => !recent(b.day)).map(([, b]) => b.merchant));
  const minTwice = salaryCents ? Math.min(salaryCents / 100, 500) : 500;
  for (const [a, b] of pairs) {
    if (!recent(b.day) || usual.has(b.merchant) || b.cents < minTwice) continue;
    add('twice', `twice:${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`, { label: b.note, cents: b.cents, day: b.day, group: b.grp });
  }

  for (const l of input.limits) {
    add('limit', `limit:${l.group}:${today.slice(0, 7)}`, { label: l.group, cents: l.cents, refCents: l.limit, group: l.group });
  }

  for (const r of recurring) {
    if (daysBetween(r.nextDay, today) > 5) add('missing', `missing:${r.merchant}:${r.nextDay}`, { label: r.note, cents: r.cents, day: r.nextDay, group: r.group });
  }
  for (const r of recurring) {
    if (r.rise) add('rise', `rise:${r.merchant}:${r.rise.toCents}`, { label: r.note, cents: r.rise.toCents, refCents: r.rise.fromCents, day: r.lastDay, group: r.group });
  }

  const windowStart = new Date(Date.parse(today) - 13 * 86_400_000).toISOString().slice(0, 10);
  const historyStart = shiftMonths(windowStart, -6);
  const known = new Set(recurring.map((r) => r.merchant));
  const largeGroups = new Set<string>();
  for (const r of rows) {
    if (!recent(r.day) || known.has(r.merchant)) continue;
    const past = rows.filter((p) => p.grp === r.grp && p.day >= historyStart && p.day < windowStart).map((p) => p.cents);
    if (past.length < 8) continue;
    const m = median(past);
    if (r.cents <= 3 * m || r.cents * 50 <= salaryCents) continue;
    largeGroups.add(r.grp);
    add('large', `large:${r.id}`, { label: r.note, cents: r.cents, refCents: Math.round(m), day: r.day, group: r.grp });
  }

  for (const r of recurring) {
    if (r.count !== 3) continue;
    const own = rows.filter((p) => p.merchant === r.merchant);
    // any fourth payment is older than the three; a start close to the oldest row is only where history begins
    if (own.length !== 3 || daysBetween(rows[0]!.day, own[0]!.day) < 35) continue;
    add('new', `new:${r.merchant}`, { label: r.note, cents: r.cents, day: r.lastDay, group: r.group });
  }

  if (Number(today.slice(8)) >= 10) {
    for (const [group, { cents, avgCents }] of Object.entries(hot)) {
      if (largeGroups.has(group) || avgCents <= 0 || cents <= avgCents * 1.5 || (cents - avgCents) * 100 <= salaryCents) continue;
      add('hot', `hot:${group}:${today.slice(0, 7)}`, { label: group, cents, refCents: avgCents, group });
    }
  }

  for (const y of input.yearly) {
    const left = daysBetween(today, y.nextDay);
    if (left >= 0 && left <= 30) add('yearly', `yearly:${y.label}:${y.nextDay}`, { label: y.label, cents: y.cents, day: y.nextDay });
  }

  if (Number(today.slice(8)) <= 7 && input.hasLastMonth) {
    const month = shiftMonths(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    add('recap', `recap:${month}`, { month });
  }

  if (input.cashCountedOn) {
    const day = input.cashCountedOn;
    const age = daysBetween(day, today);
    // a new key each week, so a dismissal lasts until the next one
    if (age >= 7) add('count', `count:${day}:${Math.floor(age / 7)}`, { day });
  }

  return out.filter((n) => !input.dismissed.has(n.key)).slice(0, 5);
}
