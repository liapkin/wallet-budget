// one spelling for letters that sound alike, Greek and Latin; longer ones first
const SOUNDS: [RegExp, string][] = [
  [/μπ/g, 'b'], [/ντ/g, 'd'], [/γκ|γγ/g, 'g'], [/ου|oo/g, 'u'], [/αι/g, 'e'], [/ει|οι|υι|ee/g, 'i'], [/αυ/g, 'af'], [/ευ/g, 'ef'],
  [/ph|φ/g, 'f'], [/th|θ/g, 't'], [/ch|χ/g, 'h'], [/ck/g, 'k'], [/c(?=[eiy])/g, 's'], [/[cqκ]/g, 'k'], [/[xξ]/g, 'ks'], [/ψ/g, 'ps'],
  [/[vβw]/g, 'b'], [/δ/g, 'd'], [/γ/g, 'g'], [/[zζσς]/g, 's'], [/[yηιυj]/g, 'i'], [/[οω]/g, 'o'],
  [/α/g, 'a'], [/ε/g, 'e'], [/λ/g, 'l'], [/μ/g, 'm'], [/ν/g, 'n'], [/π/g, 'p'], [/ρ/g, 'r'], [/τ/g, 't'],
];
const wordsOf = (s: string): string[] => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}]+/u).filter(Boolean);
const sound = (words: string[]): string =>
  SOUNDS.reduce((s, [from, to]) => s.replace(from, to), words.join('')).replace(/(.)\1+/g, '$1');

/** Edits that turn one text into the other, or `max + 1` when it takes more. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    if (Math.min(...next) > max) return max + 1;
    row = next;
  }
  return row[b.length]!;
}

/**
 * The past note that sounds like what was said: "barbel process" or "βαρβερ προσές" for "Barbell Process".
 * One letter may differ in every six sounds; `whole` when the note has no further words.
 */
export function soundsLike<T extends { note: string }>(said: string, past: T[]): { match: T; whole: boolean } | null {
  const spoken = wordsOf(said);
  const key = sound(spoken);
  if (key.length < 4) return null;
  const max = Math.floor(key.length / 6);
  const notes = new Map<string, { match: T; count: number }>();
  for (const match of past) {
    const seen = notes.get(match.note);
    if (seen) seen.count++;
    else notes.set(match.note, { match, count: 1 });
  }
  let best: { match: T; whole: boolean; off: number; count: number } | null = null;
  for (const { match, count } of notes.values()) {
    const words = wordsOf(match.note);
    // a word may have been heard as two, or two as one
    for (let size = Math.max(1, spoken.length - 1); size <= Math.min(words.length, spoken.length + 1); size++) {
      for (let at = 0; at + size <= words.length; at++) {
        const off = distance(key, sound(words.slice(at, at + size)), max);
        if (off > max) continue;
        const whole = size === words.length;
        if (!best || off < best.off || (off === best.off && (Number(whole) - Number(best.whole) || count - best.count) > 0)) best = { match, whole, off, count };
      }
    }
  }
  return best && { match: best.match, whole: best.whole };
}
