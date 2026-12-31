import { Component } from '@angular/core';
import { mount } from './testing/fixtures';
import { yearToShow } from './format';
import { storyStats, YearStory } from './year-story';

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

@Component({ imports: [YearStory], template: '<app-year-story [year]="2026" />' })
class Host {}

describe('year story', () => {
  const labels = (el: HTMLElement) => [...el.querySelectorAll('.slide h2, .slide .big')].map((n) => n.textContent!.replace(/\s+/g, ' ').trim());

  it('adds the favourite place, quiet days and big purchases', async () => {
    const el = await mount(Host, { '/api/year/2026/highlights': {
      favourite: { name: 'Corner Cafe', count: 41, cents: 20_500 }, quiet: { days: 60, longest: 4, until: '2026-08-14' },
      big: { cents: 90_000, count: 1, top: [{ name: 'Bike', day: '2026-02-02', cents: 90_000 }] },
    } });
    expect(labels(el)).toEqual(expect.arrayContaining(['Your favourite place', 'Corner Cafe', '60 days', 'One big purchase']));
    expect(el.textContent).toContain('41 payments');
  });

  it('plays without them when there are none', async () => {
    const el = await mount(Host, { '/api/year/2026/highlights': { favourite: null, quiet: null, big: null } });
    expect(labels(el)).toContain('Your 2026');
    expect(el.textContent).not.toContain('favourite');
  });
});

it('January opens the year that just ended', () => {
  expect(['2026-12-31', '2027-01-01', '2027-02-01'].map(yearToShow)).toEqual([2026, 2026, 2027]);
});
