import { foldText, foldWord, NOISE } from './dedupe.ts';
import { athensDay } from './month.ts';

export type RecurringRow = { note: string; grp: string; amountCents: number; dateUtc: string };
export type RecurringItem = {
  merchant: string; note: string; group: string; cents: number; lastDay: string; nextDay: string; count: number;
  rise: { fromCents: number; toCents: number } | null;
  /** Lowest and highest payment of a bill whose amount changes; `cents` is then the usual one. */
  range?: { lowCents: number; highCents: number };
  /** 2 or 3 for a bill that comes every second or third month. */
  everyMonths?: number;
  /** Well past its due day: skipped, or over. */
  late?: boolean;
};

type Payment<T> = { day: string; cents: number; note: string; grp: string; row: T };
type Dated = { day: string; cents: number };

export const daysBetween = (a: string, b: string): number => (Date.parse(b) - Date.parse(a)) / 86_400_000;

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};

// ---- one bill under several names

// Greek written in Latin letters, so a bill matches its own name in either alphabet
const LATIN: Record<string, string> = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
};
// how it was paid, not who was paid
const PAID_BY = new Set([...NOISE, 'bill', 'iris', 'pliromi']);

/** The words that name a bill: "Δ.Ε.Η." and "DEI BILL PAYMENT" are both "dei". */
export const billWords = (note: string): string[] => {
  const text = note.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/(?<!\p{L})(?:\p{L}\.){2,}/gu, (s) => `${s.replaceAll('.', '')} `);
  const words = text.split(/[^a-zα-ω]+/).filter((w) => !PAID_BY.has(foldText(w))).map((w) => foldWord(w).replace(/[α-ω]/g, (c) => LATIN[c]!).replace(/^(.{3,})\1$/, '$1'));
  return [...new Set(words.filter((w) => w.length > 2 && !PAID_BY.has(w)))];
};

export const billName = (note: string): string => billWords(note).join(' ');

type Named<T> = { words: string[]; all: Payment<T>[] };

// a company that changes its name: the new one starts after the old one stops, in the same group, with two words in common
function joinRenamed<T>(named: Named<T>[]): Named<T>[] {
  const out: Named<T>[] = [];
  for (const n of named.sort((a, b) => a.all[0]!.day.localeCompare(b.all[0]!.day))) {
    const old = out.find(({ words, all }) => {
      const gap = daysBetween(all.at(-1)!.day, n.all[0]!.day);
      return gap > 0 && gap <= 75 && all.at(-1)!.grp === n.all[0]!.grp && words.filter((w) => n.words.includes(w)).length >= 2;
    });
    if (old) {
      old.all.push(...n.all);
      old.words = n.words;
    } else out.push(n);
  }
  return out;
}

// ---- the pattern

/** Months between payments, or 0 when they follow no pattern. A `loose` run may drift, vary in amount and skip one month. */
function cadence(run: Dated[], loose: boolean): number {
  const m = median(run.map((p) => p.cents));
  if (!run.every((p) => (loose ? p.cents * 3 >= m && p.cents <= m * 3 : Math.abs(p.cents - m) * 2 <= m))) return 0;
  const gaps = run.slice(1).map((p, i) => daysBetween(run[i]!.day, p.day));
  const within = (from: number, to: number) => gaps.every((g) => g >= from && g <= to);
  if (!loose) return within(25, 36) ? 1 : 0;
  if (within(20, 75) && gaps.filter((g) => g > 45).length <= (run.length > 3 ? 1 : 0)) return 1;
  return within(50, 75) ? 2 : within(80, 105) ? 3 : 0;
}

/** The longest run that follows a pattern and ends at the latest payment. */
function latestRun<P extends Dated>(all: P[], loose: boolean): { run: P[]; every: number } | null {
  for (let start = 0; start <= all.length - 3; start++) {
    const run = all.slice(start);
    const every = cadence(run, loose);
    if (every) return { run, every };
  }
  return null;
}

// the run's usual day of month, placed nearest to `every` months after the last payment
function nextDayOf(run: Dated[], every: number): string {
  const doms = run.map((p) => Number(p.day.slice(8))).reverse(); // latest first, so it wins ties
  const times = (d: number) => doms.filter((x) => x === d).length;
  const usual = doms.reduce((best, d) => (times(d) > times(best) ? d : best));
  const [y, m, d] = run.at(-1)!.day.split('-').map(Number) as [number, number, number];
  // offset in months from the last payment's month, day clamped to month end
  const at = (offset: number, dom: number) => Date.UTC(y, m - 1 + offset, Math.min(dom, new Date(Date.UTC(y, m + offset, 0)).getUTCDate()));
  const target = at(every, d);
  const [next] = [every - 1, every, every + 1].map((o) => at(o, usual)).sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
  return new Date(next!).toISOString().slice(0, 10);
}

/** Remembers that the user marked this bill as over. */
export const endedKey = (i: Pick<RecurringItem, 'merchant' | 'lastDay'>): string => `ended:${i.merchant}:${i.lastDay}`;

function toItem<T>(merchant: string, { run, every }: { run: Payment<T>[]; every: number }, today: string): RecurringItem {
  const last = run.at(-1)!;
  const cents = run.map((p) => p.cents);
  const earlier = cents.slice(0, -1);
  const usual = median(earlier);
  const rose = earlier.every((c) => Math.abs(c - usual) * 100 <= usual) && last.cents * 100 > usual * 102;
  const m = median(cents);
  const varies = !rose && cents.some((c) => Math.abs(c - m) * 10 > m);
  const nextDay = nextDayOf(run, every);
  return {
    merchant, note: last.note.trim() || last.grp, group: last.grp, cents: varies ? Math.round(m) : last.cents, lastDay: last.day, nextDay, count: run.length,
    rise: rose ? { fromCents: Math.round(usual), toCents: last.cents } : null,
    ...(varies && { range: { lowCents: Math.min(...cents), highCents: Math.max(...cents) } }),
    ...(every > 1 && { everyMonths: every }),
    ...(daysBetween(nextDay, today) > 5 && { late: true }),
  };
}

/**
 * Bills still running, each with the rows it was seen in. Rows must already be spend without duplicates.
 * `billGroups` hold known bills (rent, power, phone), so their payments may vary more, and count without a note.
 */
export function recurringBills<T extends RecurringRow>(rows: T[], today: string, billGroups: string[] = []): { item: RecurringItem; rows: T[] }[] {
  const payments = rows
    .filter((r) => r.amountCents < 0)
    .map((row) => ({ day: athensDay(row.dateUtc), cents: -row.amountCents, note: row.note, grp: row.grp, row }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const names = new Map<string, Named<T>>();
  for (const p of payments) {
    const words = billWords(p.note);
    if (!words.length) continue;
    const key = words.join(' ');
    const named = names.get(key) ?? { words, all: [] };
    named.all.push(p);
    names.set(key, named);
  }
  const found: { item: RecurringItem; rows: T[] }[] = [];
  const add = (merchant: string, all: Payment<T>[]): boolean => {
    const last = all.at(-1)!;
    const loose = billGroups.includes(last.grp);
    const hit = latestRun(all, loose);
    if (!hit || daysBetween(last.day, today) >= (loose ? 30 * hit.every + 45 : 45)) return false;
    found.push({ item: toItem(merchant, hit, today), rows: hit.run.map((p) => p.row) });
    return true;
  };
  for (const { all } of joinRenamed([...names.values()])) {
    const merchant = billName(all.at(-1)!.note);
    if (add(merchant, all)) continue;
    // one shop, several payments: a subscription is the one that keeps its price
    for (let rest = all; rest.length >= 3; ) {
      const { cents } = rest.at(-1)!;
      const same = (p: Dated) => Math.abs(p.cents - cents) * 50 <= cents;
      add(`${merchant} ${cents}`, rest.filter(same));
      rest = rest.filter((p) => !same(p));
    }
  }
  for (const group of billGroups) {
    const all = payments.filter((p) => p.grp === group);
    // rent often has no note, or only says "rent"; a group of named shops is not one bill
    const unnamed = all.filter((p) => ['', billName(group)].includes(billName(p.note))).length;
    if (unnamed * 2 > all.length && !found.some((f) => f.item.group === group)) add(group.toLowerCase(), all);
  }
  return found.sort((a, b) => a.item.nextDay.localeCompare(b.item.nextDay) || a.item.merchant.localeCompare(b.item.merchant));
}

export const recurring = (rows: RecurringRow[], today: string, billGroups?: string[]): RecurringItem[] =>
  recurringBills(rows, today, billGroups).map((b) => b.item);

/** What the bills cost a month. A late one may be over, so it does not count. */
export const recurringTotal = (items: RecurringItem[]): number =>
  items.reduce((sum, i) => sum + (i.late ? 0 : Math.round(i.cents / (i.everyMonths ?? 1))), 0);
