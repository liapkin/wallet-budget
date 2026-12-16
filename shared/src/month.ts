import type { Config, Rec } from './types.ts';

const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit' });

export const athensMonth = (isoUtc: string): string => {
  const p = f.formatToParts(new Date(isoUtc));
  return `${p.find((x) => x.type === 'year')!.value}-${p.find((x) => x.type === 'month')!.value}`;
};

/** Month a record counts in: a salary advance paid near month end belongs to the next month. */
export function recordMonth(rec: Pick<Rec, 'type' | 'note' | 'dateUtc'>, cfg: Config): string {
  const note = rec.note.toLowerCase();
  const advance = rec.type === 'Income' && cfg.income.advanceKeywords?.some((k) => k && note.includes(k.toLowerCase()));
  if (!advance || Number(athensDay(rec.dateUtc).slice(8)) < 20) return athensMonth(rec.dateUtc);
  const [y, m] = athensMonth(rec.dateUtc).split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

const full = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' });

/** Athens calendar day (YYYY-MM-DD) of an ISO instant, default now. */
export const athensDay = (iso?: string): string => dayFmt.format(iso ? new Date(iso) : new Date());

// Athens wall clock minus UTC, in ms, at instant t.
const offsetAt = (t: number): number => {
  const v = Object.fromEntries(full.formatToParts(new Date(t)).map((x) => [x.type, parseInt(x.value)]));
  return Date.UTC(v['year'], v['month'] - 1, v['day'], v['hour'], v['minute'], v['second']) - t;
};

export const athensLocalToUtc = (y: number, mo: number, d: number, h: number, mi: number, s: number): string => {
  const guess = Date.UTC(y, mo - 1, d, h, mi, Math.round(s));
  const offset = offsetAt(guess);
  const offset2 = offsetAt(guess - offset); // recompute at the result to handle DST edges
  return new Date(guess - (offset2 !== offset ? offset2 : offset)).toISOString();
};
