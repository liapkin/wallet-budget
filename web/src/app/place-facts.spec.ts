import { budgetPlace, cashPlace, forecastPlace, goalsPlace, groceriesPlace, habitsPlace, networthPlace, recordsPlace, recurringPlace } from './place-facts';
import { fmt } from './format';

const today = '2026-12-22';

describe('networth scene', () => {
  const height = (cents: number) => (networthPlace(cents, null, [], false).place as { height: number }).height;

  it('grows with the total, has a floor and is 0 at or below zero', () => {
    expect(height(-5)).toBe(0);
    expect(height(0)).toBe(0);
    expect(height(100)).toBe(0.15);
    expect(height(1_000_000)).toBe(0.5);
    expect(height(2_000_000)).toBeGreaterThan(height(1_000_000));
    expect(height(10_000_000_000)).toBe(1);
  });

  it('is happy when up, worried when down by more than 2%, else calm', () => {
    expect(networthPlace(101, 100, [], false).mood).toBe('happy');
    expect(networthPlace(99_000, 100_000, [], false).mood).toBe('calm');
    expect(networthPlace(97_000, 100_000, [], false).mood).toBe('worried');
    expect(networthPlace(97_000, null, [], false).mood).toBe('calm');
  });

  it('tells the distance from the highest seen, and nothing about size while hidden', () => {
    expect(networthPlace(8000, null, [{ day: '2026-12-01', cents: 10_000 }], false).sub).toContain(fmt(2000));
    expect(networthPlace(12_000, null, [{ day: '2026-12-01', cents: 10_000 }], false).sub).toContain('highest');
    const h = networthPlace(1, 100_000, [], true);
    expect(h.place).toEqual({ kind: 'networth', height: 0.5 });
    expect(h.mood).toBe('calm');
  });
});

describe('goals scene', () => {
  const g = (label: string, have: number, target: number) => ({ label, have, target });

  it('caps each goal at its target and names the closest', () => {
    const s = goalsPlace([g('Emergency fund', 500, 1000), g('Sinking fund', 3000, 1000)])!;
    expect(s.place).toEqual({ kind: 'goals', progress: 0.75 });
    expect(s.mood).toBe('calm');
    expect(s.message).toContain('Emergency fund');
    expect(s.sub).toContain(fmt(500));
  });

  it('is happy when all are met and absent without targets', () => {
    expect(goalsPlace([g('A', 10, 10)])!.mood).toBe('happy');
    expect(goalsPlace([g('A', 10, 0)])).toBeNull();
  });
});

describe('forecast scene', () => {
  const f = (lowest: number, belowZeroDay: string | null = null) =>
    forecastPlace({ lowestCents: lowest, belowZeroDay, salaryCents: 100_000, events: [], nextPayday: null });

  it('storms below zero, clouds under a tenth of the salary, else clear', () => {
    expect([f(-1, today).place, f(-1, today).mood]).toEqual([{ kind: 'forecast', weather: 'storm' }, 'worried']);
    expect([f(9999).place, f(9999).mood]).toEqual([{ kind: 'forecast', weather: 'cloud' }, 'calm']);
    expect([f(10_000).place, f(10_000).mood]).toEqual([{ kind: 'forecast', weather: 'clear' }, 'happy']);
  });

  it('counts the bills before payday', () => {
    const s = forecastPlace({
      lowestCents: 50_000, belowZeroDay: null, salaryCents: 0, nextPayday: '2026-12-28',
      events: [{ day: '2026-12-23', kind: 'bill' }, { day: '2026-12-29', kind: 'bill' }, { day: '2026-12-28', kind: 'income' }],
    });
    expect(s.sub).toBe('One bill is still to come before payday.');
  });
});

describe('recurring scene', () => {
  const due = (nextDay: string) => ({ nextDay, cents: 100 });

  it('takes the next three payments within 7 days', () => {
    const s = recurringPlace(['2026-12-29', '2026-12-23', '2026-12-30', '2026-12-21', '2026-12-22', '2026-12-24'].map(due), today);
    expect(s.place).toEqual({ kind: 'recurring', days: [0, 1, 2] });
    expect(s.message).toContain('4');
    expect(s.sub).toContain(fmt(400));
  });

  it('is happy with nothing due this week', () => {
    const s = recurringPlace([due('2027-01-15')], today);
    expect([s.place, s.mood]).toEqual([{ kind: 'recurring', days: [] }, 'happy']);
  });
});

describe('cash scene', () => {
  it('steps the stacks and worries under 10 euro', () => {
    const stacks = [0, 999, 1000, 2000, 5000, 10_000, 20_000].map((c) => (cashPlace(c, 0, false).place as { stacks: number }).stacks);
    expect(stacks).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(cashPlace(999, 0, false).mood).toBe('worried');
    expect(cashPlace(1000, 0, false).mood).toBe('calm');
    expect(cashPlace(10_000, 0, false).mood).toBe('happy');
  });

  it('shows the same pile while amounts are hidden', () => {
    expect(cashPlace(0, 2, true)).toMatchObject({ place: { stacks: 3 }, mood: 'calm' });
  });
});

describe('records scene', () => {
  const at = (day: string) => ({ dateUtc: `${day}T10:00:00Z` });

  it('counts the last 7 days in the running month', () => {
    const s = recordsPlace([at('2026-12-15'), at('2026-12-16'), at('2026-12-21')], '2026-12', today)!;
    expect(s.place).toEqual({ kind: 'records', receipts: 1 });
    expect(s.message).toBe('2 records in the last seven days.');
    expect(s.sub).toBe('The latest one is from yesterday.');
    expect(recordsPlace(Array(40).fill(at('2026-12-22')), '2026-12', today)!.place).toEqual({ kind: 'records', receipts: 7 });
  });

  it('counts the whole of an earlier month and never worries', () => {
    const s = recordsPlace(Array(33).fill(at('2026-11-02')), '2026-11', today)!;
    expect([s.place, s.mood]).toEqual([{ kind: 'records', receipts: 3 }, 'happy']);
    expect(s.sub).toBe('Something was noted on one day of it.');
    expect(recordsPlace([at('2026-12-01')], '2026-12', today)!.mood).toBe('calm');
    expect(recordsPlace([], '2026-11', today)).toBeNull();
  });
});

describe('budget scene', () => {
  const a = (core: number) => budgetPlace({ salary: 1000, core, fun: 100, sinking: 100 })!;

  it('loads the boat with core, fun and sinking', () => {
    expect([a(500).place, a(500).mood]).toEqual([{ kind: 'budget', load: 0.7 }, 'happy']);
    expect(a(700).mood).toBe('calm');
    expect(a(800).mood).toBe('calm');
    expect(a(801).mood).toBe('worried');
    expect(budgetPlace({ salary: 0, core: 1, fun: 0, sinking: 0 })).toBeNull();
  });
});

describe('groceries scene', () => {
  it('fills with what is ticked', () => {
    expect(groceriesPlace(1, 4, 2)).toMatchObject({ place: { filled: 0.25 }, mood: 'calm', message: '3 items left to find.' });
    expect(groceriesPlace(4, 4, 0)!.mood).toBe('happy');
    expect(groceriesPlace(0, 0, 0)).toBeNull();
  });
});

describe('habits scene', () => {
  it('marks the days on which everything was done, oldest first', () => {
    const done = new Set(['a|2026-12-20', 'b|2026-12-20', 'a|2026-12-21', 'b|2026-12-21', 'a|2026-12-22']);
    const s = habitsPlace(['a', 'b'], done, today)!;
    expect(s.place).toEqual({ kind: 'habits', days: [false, false, false, false, true, true, false] });
    expect(s.message).toBe('2 days in a row with everything done.');
    expect(s.sub).toBe('One habit is still open today.');
    expect(s.mood).toBe('calm');
    expect(habitsPlace(['a'], done, today)!.mood).toBe('happy');
    expect(habitsPlace([], done, today)).toBeNull();
  });
});
