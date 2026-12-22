import type { Level } from './budget.ts';

/** Pip's village, one item for each month that ended within budget, in this order. */
export const VILLAGE_ITEMS = ['path', 'fence', 'lamp', 'garden', 'well', 'house', 'chimney', 'mailbox', 'bench', 'windmill', 'bridge', 'flag'] as const;

/** A month once earned is never taken back, whatever it is judged later. */
export const earnedMonths = (stored: string[], judged: { month: string; level: Level }[]): string[] =>
  [...new Set([...stored, ...judged.filter((j) => j.level === 'within' || j.level === 'funOver').map((j) => j.month)])].sort();
