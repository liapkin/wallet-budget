import { merchantOf } from './insights.ts';
import { athensDay } from './month.ts';
import { daysBetween } from './recurring.ts';
import type { Currency } from './types.ts';

export type AskRow = { id: number; note: string | null; account: string; amountCents: number; dateUtc: string; suggestion: { group: string } | null };
/** One "what was this?" for a notification: two groups to pick from. */
/** `at`: the payment's time, so a late answer never lands on another record that took over the id. */
export type Question = { id: number; at: string; text: string; groups: string[] };

const MIN_CENTS = 500;
const DAYS = 7;

/** A note or account name for a lock screen: no account or card numbers. */
const safeNote = (note: string): string =>
  note.replace(/\b[A-Z]{2}\d{2}(?=[\s-]?[\dA-Z]{4})/gi, ' ').replace(/\d[\d\s-]{2,}\d/g, ' ').replace(/\d/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

const dayName = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(day)).replace(',', '');

/** `rows`: expenses whose group is a guess. `past`: earlier expenses with their groups. */
export function questions(rows: AskRow[], past: { note: string | null; grp: string }[], today: string, currency: Currency): Question[] {
  const ranked = (list: { grp: string }[]) => {
    const counts = new Map<string, number>();
    for (const { grp } of list) counts.set(grp, (counts.get(grp) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  };
  const common = ranked(past);
  return rows
    .map((r) => ({ ...r, day: athensDay(r.dateUtc) }))
    .filter((r) => r.amountCents <= -MIN_CENTS && daysBetween(r.day, today) <= DAYS)
    .sort((a, b) => b.dateUtc.localeCompare(a.dateUtc))
    .map((r) => {
      const merchant = merchantOf(r.note ?? '');
      const same = merchant ? ranked(past.filter((p) => merchantOf(p.note ?? '') === merchant)) : [];
      const groups = [...new Set([r.suggestion?.group ?? 'Other', ...same, ...common])].filter((g) => g && g !== 'Other').slice(0, 2);
      const money = `${currency === 'USD' ? '$' : '€'}${(-r.amountCents / 100).toFixed(2)}`;
      const account = safeNote(r.account);
      const what = safeNote(r.note ?? '') || (account && `from ${account}`) || 'no note';
      return { id: r.id, at: r.dateUtc, text: `${money}, ${what}, ${dayName(r.day)}`, groups };
    });
}
