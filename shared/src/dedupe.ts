import type { Rec } from './types.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// generic payment words that say nothing about who was paid
export const NOISE = new Set(['card', 'pos', 'terminal', 'tid', 'visa', 'mastercard', 'payment']);
// banks mix Greek capitals that look Latin (Μ, Ν, Υ, Χ...) into Latin words; lowercased they render as odd glyphs, so fold them back
const LOOKALIKE: Record<string, string> = { α: 'a', β: 'b', ε: 'e', ζ: 'z', η: 'h', ι: 'i', κ: 'k', μ: 'm', ν: 'n', ο: 'o', ρ: 'p', τ: 't', υ: 'y', χ: 'x' };
/** Lowercase with every lookalike folded, for comparing two texts that are both folded. */
export const foldText = (s: string): string => s.toLowerCase().replace(/[α-ω]/g, (c) => LOOKALIKE[c] ?? c);
export const foldWord = (w: string): string => (/[a-z]/.test(w) ? foldText(w) : w);
export const pairKey = (a: number, b: number): string => `${Math.min(a, b)}-${Math.max(a, b)}`;

const nameWords = (note: string): string[] =>
  note.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !NOISE.has(w)).map(foldWord);
const match = (a: string[], b: string[]): boolean => a.some((x) => b.some((y) => x.startsWith(y) || y.startsWith(x)));

export const alike = (noteA: string, noteB: string): boolean => match(nameWords(noteA), nameWords(noteB));
/** Both notes name something and nothing matches: the two may be different payments. */
export function doubtful(noteA: string, noteB: string): boolean {
  const [a, b] = [nameWords(noteA), nameWords(noteB)];
  return a.length > 0 && b.length > 0 && !match(a, b);
}

/** How far Athens local time is ahead of UTC at that moment. */
const athensOffset = (t: number): number => Date.parse(`${new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Athens' }).replace(' ', 'T')}Z`) - Math.floor(t / 1000) * 1000;

// Returns Map<duplicate id, kept TRANSFER id>. One-to-one: each TRANSFER absorbs at most one MOBILE_PAYMENT,
// and at most one copy of itself that was saved with Athens local time as if it were UTC.
// `differs` tells from more than notes and amounts that a phone record and a bank record are two payments.
export function dedupe(recs: Rec[], notSame = new Set<string>(), differs: (mobileId: number, transferId: number) => boolean = () => false): Map<number, number> {
  const timed = (paymentType: string) => recs.filter((r) => r.paymentType === paymentType)
    .map((r) => ({ id: r.id, account: r.account, amount: r.amountCents, t: Date.parse(r.dateUtc), words: nameWords(r.note) }))
    .sort((a, b) => a.t - b.t);
  const mobiles = timed('MOBILE_PAYMENT');
  const transfers = new Map<number, ReturnType<typeof timed>>();
  for (const x of timed('TRANSFER')) {
    const same = transfers.get(x.amount);
    if (same) same.push(x);
    else transfers.set(x.amount, [x]);
  }
  const used = new Set<number>();
  const dups = new Map<number, number>();
  for (const same of transfers.values()) {
    for (const x of same) {
      if (used.has(x.id)) continue;
      const copy = same.find((y) => {
        const gap = y.t - x.t;
        return gap > HOUR && gap < 4 * HOUR && !used.has(y.id) && y.account === x.account && match(x.words, y.words)
          && !notSame.has(pairKey(x.id, y.id)) && Math.abs(gap - athensOffset(x.t)) <= 60_000;
      });
      if (!copy) continue;
      used.add(copy.id);
      dups.set(copy.id, x.id);
    }
  }
  // names first, so a stranger of the same amount cannot take the record that belongs to another payment
  for (const byName of [true, false]) {
    for (const m of mobiles) {
      if (dups.has(m.id)) continue;
      let hit: (typeof mobiles)[number] | undefined;
      for (const x of transfers.get(m.amount) ?? []) {
        if (x.t < m.t - DAY || x.t > m.t + 7 * DAY || used.has(x.id) || notSame.has(pairKey(m.id, x.id))) continue;
        if (byName && !match(m.words, x.words)) continue;
        if (differs(m.id, x.id)) continue;
        if (!hit || Math.abs(x.t - m.t) < Math.abs(hit.t - m.t)) hit = x;
      }
      if (!hit) continue;
      used.add(hit.id);
      dups.set(m.id, hit.id);
    }
  }
  return dups;
}
