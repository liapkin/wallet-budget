import { merchantOf } from './insights.ts';

/** One payment that counts as spending. `oneOff`: a big purchase the sinking fund pays. */
export type SpendRow = { day: string; note: string; cents: number; oneOff: boolean };
export type YearHighlights = {
  favourite: { name: string; count: number; cents: number } | null;
  /** `until`: the last day of the longest run. */
  quiet: { days: number; longest: number; until: string } | null;
  big: { cents: number; count: number; top: { name: string; day: string; cents: number }[] } | null;
};

const MIN_VISITS = 5;
const nextDay = (day: string): string => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

/** What a year's payments tell beyond totals. Today is not over, so it is not a quiet day yet. */
export function yearHighlights(all: SpendRow[], year: number, today: string): YearHighlights {
  const rows = all.filter((r) => r.day.startsWith(`${year}-`)).sort((a, b) => a.day.localeCompare(b.day));
  if (!rows.length) return { favourite: null, quiet: null, big: null };

  const places = new Map<string, { name: string; count: number; cents: number }>();
  for (const r of rows) {
    const key = merchantOf(r.note);
    if (!key) continue;
    const p = places.get(key);
    places.set(key, { name: r.note, count: (p?.count ?? 0) + 1, cents: (p?.cents ?? 0) + r.cents });
  }
  const most = [...places.values()].sort((a, b) => b.count - a.count || b.cents - a.cents)[0];

  const paid = new Set(rows.map((r) => r.day));
  const end = `${year + 1}-01-01`;
  let [days, run, longest, until] = [0, 0, 0, ''];
  for (let day = all.some((r) => r.day < `${year}-`) ? `${year}-01-01` : rows[0]!.day; day < end && day < today; day = nextDay(day)) {
    run = paid.has(day) ? 0 : run + 1;
    if (run) days++;
    if (run > longest) [longest, until] = [run, day];
  }

  const bigs = rows.filter((r) => r.oneOff).sort((a, b) => b.cents - a.cents);
  return {
    favourite: most && most.count >= MIN_VISITS ? most : null,
    quiet: days ? { days, longest, until } : null,
    big: bigs.length ? { cents: bigs.reduce((s, r) => s + r.cents, 0), count: bigs.length, top: bigs.slice(0, 3).map(({ note, day, cents }) => ({ name: note, day, cents })) } : null,
  };
}
