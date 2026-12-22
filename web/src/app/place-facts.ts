/** What Pip says and does on each page. Pure: every number comes from what the page already loaded. */
import { streak } from '../../../shared/src/habits.ts';
import { athensDay } from '../../../shared/src/month.ts';
import { daysBetween } from '../../../shared/src/recurring.ts';
import { fmt, isoDay } from './format';
import type { Place, PlaceMood } from './ui/harbour/place-types';

export type PlaceFacts = { place: Place; mood: PlaceMood; message: string; sub: string };

const facts = (place: Place, mood: PlaceMood, message: string, sub = ''): PlaceFacts => ({ place, mood, message, sub });
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const count = (n: number, one: string, many: string) => (n === 1 ? `One ${one}` : `${n} ${many}`);

export function networthPlace(totalCents: number, agoCents: number | null, history: { day: string; cents: number }[], hidden: boolean): PlaceFacts {
  // a log scale needs no setting and keeps growing: 100 units is the ground, a million is the top
  const height = hidden ? 0.5 : totalCents > 0 ? Math.min(1, Math.max(0.15, Math.log10(totalCents / 10_000) / 4)) : 0;
  const diff = hidden || agoCents === null ? 0 : totalCents - agoCents;
  const mood = diff > 0 ? 'happy' : agoCents !== null && diff < -Math.abs(agoCents) * 0.02 ? 'worried' : 'calm';
  const message =
    mood === 'happy' ? 'The lighthouse is going up. Nice building.'
    : mood === 'worried' ? 'A few stones came loose this month. We can stack them again.'
    : 'The lighthouse is standing steady.';
  const peak = history.reduce<{ day: string; cents: number } | null>((best, h) => (!best || h.cents > best.cents ? h : best), null);
  const sub = !peak ? 'It grows taller as your total grows.'
    : totalCents >= peak.cents ? 'This is the highest total so far.'
    : `${fmt(peak.cents - totalCents)} below the highest, seen ${isoDay(peak.day)}.`;
  return facts({ kind: 'networth', height }, mood, message, sub);
}

export function goalsPlace(goals: { label: string; have: number; target: number }[]): PlaceFacts | null {
  const set = goals.filter((g) => g.target > 0).map((g) => ({ ...g, have: Math.min(g.target, Math.max(0, g.have)) }));
  if (!set.length) return null;
  const target = set.reduce((s, g) => s + g.target, 0);
  const left = target - set.reduce((s, g) => s + g.have, 0);
  const place: Place = { kind: 'goals', progress: (target - left) / target };
  if (!left) return facts(place, 'happy', 'Every goal is met. Anchors up!', 'Raise a target and Pip starts on the next ship.');
  const closest = set.filter((g) => g.have < g.target).sort((a, b) => b.have / b.target - a.have / a.target)[0]!;
  return facts(place, 'calm', `${closest.label} is closest to done.`, `${fmt(left)} more and the ship sails.`);
}

export function forecastPlace(f: {
  lowestCents: number; belowZeroDay: string | null; salaryCents: number; nextPayday: string | null; events: { day: string; kind: string }[];
}): PlaceFacts {
  const weather = f.belowZeroDay || f.lowestCents < 0 ? 'storm' : f.lowestCents * 10 < f.salaryCents ? 'cloud' : 'clear';
  const [mood, message] = ({
    storm: ['worried', 'Rough water ahead. There is still time to steer.'],
    cloud: ['calm', 'Some clouds: the water gets shallow for a bit.'],
    clear: ['happy', 'Clear skies ahead.'],
  } as const)[weather];
  const bills = f.events.filter((e) => e.kind !== 'income' && (!f.nextPayday || e.day < f.nextPayday)).length;
  const until = f.nextPayday ? 'before payday' : 'in the next 90 days';
  const sub = bills ? `${count(bills, 'bill is', 'bills are')} still to come ${until}.` : `No bills left ${until}.`;
  return facts({ kind: 'forecast', weather }, mood, message, sub);
}

export function recurringPlace(payments: { nextDay: string; cents: number }[], today = athensDay()): PlaceFacts {
  const week = payments
    .map((p) => ({ cents: p.cents, days: daysBetween(today, p.nextDay) }))
    .filter((p) => p.days >= 0 && p.days <= 7)
    .sort((a, b) => a.days - b.days);
  const place: Place = { kind: 'recurring', days: week.slice(0, 3).map((p) => p.days) };
  if (!week.length) return facts(place, 'happy', 'Nothing due this week. The ferries are resting.', 'Each one is a bill due within seven days.');
  return facts(place, 'calm', `${count(week.length, 'payment is', 'payments are')} due this week.`, `${fmt(week.reduce((s, p) => s + p.cents, 0))} in all.`);
}

const CASH_STEPS = [1000, 2000, 5000, 10_000, 20_000];

export function cashPlace(cents: number, paidThisWeek: number, hidden: boolean): PlaceFacts {
  const sub = paidThisWeek ? `${count(paidThisWeek, 'cash payment', 'cash payments')} in the last seven days.` : 'No cash payments in the last seven days.';
  // the height of the piles would give the amount away
  if (hidden) return facts({ kind: 'cash', stacks: 3 }, 'calm', 'Your coins are tucked away.', sub);
  const stacks = cents > 0 ? 1 + CASH_STEPS.filter((s) => cents >= s).length : 0;
  const [mood, message]: [PlaceMood, string] =
    cents < 1000 ? ['worried', 'The pocket is nearly empty.']
    : cents < 10_000 ? ['calm', 'Enough coins for the small things.']
    : ['happy', 'A good solid pile of coins.'];
  return facts({ kind: 'cash', stacks }, mood, message, sub);
}

/** `records`: the viewed month's rows without duplicates. */
export function recordsPlace(records: { dateUtc: string }[], month: string, today = athensDay()): PlaceFacts | null {
  if (!records.length) return null;
  const days = records.map((r) => athensDay(r.dateUtc));
  if (month !== today.slice(0, 7)) {
    const noted = new Set(days).size;
    return facts({ kind: 'records', receipts: Math.min(7, Math.ceil(records.length / 16)) }, 'happy', 'That month is all in the bucket.',
      `Something was noted on ${noted === 1 ? 'one day' : `${noted} days`} of it.`);
  }
  const from = addDays(today, -6);
  const n = days.filter((d) => d >= from && d <= today).length;
  // only the running month is loaded, so in its first week "seven days" would undercount
  const span = from.startsWith(month) ? 'in the last seven days' : 'so far this month';
  const latest = days.reduce((a, b) => (a > b ? a : b));
  const ago = daysBetween(latest, today);
  return facts({ kind: 'records', receipts: Math.min(7, Math.ceil(n / 4)) }, n ? 'happy' : 'calm',
    n ? `${count(n, 'record', 'records')} ${span}.` : `A quiet bucket: no records ${span}.`,
    `The latest one is from ${ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `${ago} days ago`}.`);
}

/** Investing is what is left over, so it is not part of the load. */
export function budgetPlace(a: { salary: number; core: number; fun: number; sinking: number }): PlaceFacts | null {
  if (a.salary <= 0) return null;
  const load = (a.core + a.fun + a.sinking) / a.salary;
  const [mood, message]: [PlaceMood, string] =
    load > 1 ? ['worried', 'The boat sits low. A little less cargo and it floats.']
    : load > 0.8 ? ['calm', 'A full boat, still floating.']
    : ['happy', 'The boat rides light and easy.'];
  return facts({ kind: 'budget', load }, mood, message, `${Math.round(load * 100)}% of the salary is spoken for before investing.`);
}

export function groceriesPlace(checked: number, total: number, storesLeft: number): PlaceFacts | null {
  if (!total) return null;
  const place: Place = { kind: 'groceries', filled: checked / total };
  if (checked === total) return facts(place, 'happy', 'Everything is in the crate. Well shopped!', 'Reset the list when the next week starts.');
  const sub = storesLeft ? `Spread over ${storesLeft === 1 ? 'one store' : `${storesLeft} stores`}.` : 'Only pantry items remain.';
  return facts(place, 'calm', checked ? `${count(total - checked, 'item', 'items')} left to find.` : 'The crate is ready when you are.', sub);
}

/** `done` holds "habit|day" keys. */
export function habitsPlace(ids: string[], done: ReadonlySet<string>, today = athensDay()): PlaceFacts | null {
  if (!ids.length) return null;
  const full = (day: string) => ids.every((id) => done.has(`${id}|${day}`));
  const days = Array.from({ length: 7 }, (_, i) => full(addDays(today, i - 6)));
  const logged = [...new Set([...done].map((k) => k.slice(k.lastIndexOf('|') + 1)))];
  const n = streak(logged.filter(full), today);
  const open = ids.filter((id) => !done.has(`${id}|${today}`)).length;
  const message =
    n > 1 ? `${n} days in a row with everything done.`
    : n === 1 ? 'One full day in the bank. The next makes two.'
    : 'Every day is a fresh start.';
  return facts({ kind: 'habits', days }, open ? 'calm' : 'happy', message, open ? `${count(open, 'habit is', 'habits are')} still open today.` : 'All done for today.');
}
