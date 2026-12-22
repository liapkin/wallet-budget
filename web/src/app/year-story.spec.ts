import { storyStats } from './year-story';

const cell = (cents: number) => ({ cents, count: 1 });
const summary = {
  '2025-01': { Groceries: cell(100), Fuel: cell(900) },
  '2025-02': { Groceries: cell(100) },
  '2025-12': { Groceries: cell(99999) },
  '2026-01': { Groceries: cell(300), Fuel: cell(100), Investing: cell(5000) },
  '2026-02': { Groceries: cell(200) },
  '2026-03': { Kiosk: cell(50) },
  '2026-12': { Groceries: cell(10) },
};
const stats = (income: Record<string, number> = {}, today = '2026-12-15', year = 2026) => storyStats(summary, income, year, ['Income', 'Investing'], today);

describe('storyStats', () => {
  it('totals and podium include the running month, extremes do not', () => {
    const s = stats();
    expect(s.running).toBe(true);
    expect(s.total).toBe(660);
    expect(s.average).toBe(165);
    expect(s.top.map((t) => t.group)).toEqual(['Groceries', 'Fuel', 'Kiosk']);
    expect(s.low).toEqual({ month: '2026-03', cents: 50 });
    expect(s.high).toEqual({ month: '2026-01', cents: 400 });
  });

  it('compares only months both years have', () => {
    expect(stats().change).toEqual({ group: 'Fuel', cents: 100, prevCents: 900, range: 'January to February' });
  });

  it('has no change without a previous year', () => {
    expect(storyStats({ '2026-01': summary['2026-01'] }, {}, 2026, [], '2026-12-15').change).toBeNull();
  });

  it('saved share uses complete months and needs income', () => {
    expect(stats().savedPct).toBeNull();
    expect(stats({ '2026-01': 1300, '2026-12': 5000 }).savedPct).toBe(50);
    expect(stats({ '2026-01': 325 }).savedPct).toBe(-100);
  });
});
