import { foldText } from './dedupe.ts';
import { athensDay } from './month.ts';
import type { Owed, Rec } from './types.ts';

export type OwedRow = Pick<Rec, 'id' | 'note' | 'amountCents' | 'type' | 'dateUtc'>;
export type OwedStatus = { debt: Owed; leftCents: number; payments: { id: number; day: string; cents: number }[] };

const nameWords = (s: string): string[] => foldText(s.normalize('NFD').replace(/\p{M}/gu, '')).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** What is left of each debt, and the payments that brought it down. Rows must not hold duplicates. */
export function owedStatus(debts: Owed[], rows: OwedRow[]): OwedStatus[] {
  const status = debts.map((debt) => ({ debt, leftCents: debt.cents, payments: [] as OwedStatus['payments'], name: nameWords(debt.person) }));
  if (!status.length) return [];
  const oldestFirst = [...status].sort((a, b) => a.debt.since.localeCompare(b.debt.since));
  for (const r of [...rows].sort((a, b) => a.dateUtc.localeCompare(b.dateUtc) || a.id - b.id)) {
    const side = r.type === 'Income' ? 'them' : 'me';
    const cents = Math.abs(r.amountCents);
    const mine = oldestFirst.filter((s) => s.debt.side === side && s.name.length && cents <= s.leftCents);
    if (!mine.length) continue;
    const words = nameWords(r.note);
    const day = athensDay(r.dateUtc);
    const hit = mine.find((s) => day >= s.debt.since && s.name.every((w) => words.includes(w)));
    if (!hit) continue;
    hit.leftCents -= cents;
    hit.payments.push({ id: r.id, day, cents });
  }
  return status.map(({ name: _, ...s }) => s);
}
