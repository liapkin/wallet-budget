import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';
import { allocation, monthStatus } from '../../../shared/src/budget.ts';
import type { Row } from './api';
import { addMonths, fmt } from './format';
import { Month } from './month';
import { recapStats } from './month-story';
import { config, month as now, responses, row } from './testing/fixtures';
import { hidden } from './ui/privacy';

vi.mock('echarts/core', () => ({
  use() {}, registerTheme() {}, init: () => ({ setOption() {}, resize() {}, dispose() {} }),
}));

const cell = (cents: number) => ({ cents, count: 1 });
const cfg = () => {
  const c = config();
  c.allocation.funGroups = ['Kiosk', 'Takeout'];
  c.allocation.funPerMonth = 10000;
  c.wallet.excludedGroups = ['Investing'];
  c.wallet.completeFrom = null;
  return c;
};
const close = {
  transfers: [
    { key: 'emergency', label: 'Emergency fund', from: 'Main', to: 'Savings', cents: 2000 },
    { key: 'sinking', label: 'Sinking fund', from: 'Main', to: 'Savings', cents: 0 },
  ],
  done: ['emergency'],
};
const stats = (over: Partial<Parameters<typeof recapStats>[0]> = {}) =>
  recapStats({ cfg: cfg(), month: '2026-11', spend: {}, typed: {}, records: [], close: null, today: '2026-12-10', ...over });

describe('recapStats', () => {
  it('judges the whole month and matches the Month screen plan figures', () => {
    const c = cfg();
    const spend = { '2026-11': { Kiosk: cell(12000), Gifts: cell(700) } };
    const s = stats({ spend });
    const st = monthStatus(c, { Kiosk: 12000, Gifts: 700 }, {});
    expect(st.unplanned).toBe(700);
    expect(s.level).toBe('funOver');
    expect(s.plan).toEqual({ spend: st.core + st.fun + st.unplanned, budget: allocation(c).core + allocation(c).fun, extra: 0 });
    expect(stats({ spend: { '2026-11': { Kiosk: cell(10000) } } }).level).toBe('within');
    expect(stats({ spend: { '2026-11': { Gifts: cell(50000) } } }).level).toBe('over');
    expect(stats({ spend: { '2026-11': { Gifts: cell(900000) } } }).level).toBe('deficit');
    c.allocation.funPerMonth = 0;
    c.coreExpenses = [];
    expect(stats({ cfg: c }).level).toBe('none');
  });

  it('has nothing to show for a month without data', () => {
    expect(stats()).toMatchObject({ plan: null, changes: [], largest: null, transfers: [] });
  });

  it('ranks changes against the earlier months that have data', () => {
    const spend = {
      '2026-08': { Kiosk: cell(1000), Fuel: cell(400), Investing: cell(9), Income: cell(-9) },
      '2026-10': { Kiosk: cell(2000), Takeout: cell(500), Car: cell(10) },
      '2026-11': { Kiosk: cell(5000), Takeout: cell(250), Investing: cell(90000), Income: cell(-90000) },
      '2026-07': { Kiosk: cell(999999) },
    };
    expect(stats({ spend }).changes).toEqual([{ group: 'Kiosk', diff: 3500 }, { group: 'Fuel', diff: -200 }, { group: 'Car', diff: -5 }]);
    const c = cfg();
    c.wallet.completeFrom = '2026-10';
    expect(stats({ spend, cfg: c }).changes[0]).toEqual({ group: 'Kiosk', diff: 3000 });
    c.wallet.completeFrom = '2026-12';
    expect(stats({ spend, cfg: c }).changes).toEqual([]);
  });

  it('picks the biggest discretionary record', () => {
    const records = [
      row(1, { grp: 'Housing', amountCents: -90000 }),
      row(2, { grp: 'Kiosk', amountCents: -300, note: '', category: 'Snacks', dateUtc: '2026-11-07T10:00:00Z' }),
      row(3, { grp: 'Takeout', amountCents: -200 }),
      row(4, { grp: 'Kiosk', amountCents: -800, isDup: true }),
      row(5, { grp: 'Investing', amountCents: -5000 }),
    ];
    // Housing feeds a core line in the example seed
    expect(stats({ records: records as Row[] }).largest).toEqual({ label: 'Snacks', cents: 300, day: 7 });
  });

  it('counts a linked record as core, not fun', () => {
    const spend = { '2026-11': { Kiosk: cell(12000) } };
    const linked = { [cfg().coreExpenses[0]!.key]: { Kiosk: 5000 } };
    const records = [row(1, { grp: 'Kiosk', amountCents: -5000, coreKey: 'x' }), row(2, { grp: 'Kiosk', amountCents: -300 })] as Row[];
    const s = stats({ spend, linked, records });
    expect(s.level).toBe('within');
    expect(s.largest!.cents).toBe(300);
  });

  it('leaves a fun group that feeds a core line out of the largest purchase', () => {
    const c = cfg();
    c.coreExpenses = [{ key: 'snacks', label: 'Snacks', plan: 5000, source: 'wallet:Kiosk' }];
    const records = [row(1, { grp: 'Kiosk', amountCents: -5000 }), row(2, { grp: 'Takeout', amountCents: -300 })] as Row[];
    expect(stats({ cfg: c, records }).largest!.cents).toBe(300);
  });

  it('lists transfers only for the month that just ended', () => {
    expect(stats({ close }).transfers).toEqual([{ key: 'emergency', label: 'Emergency fund', cents: 2000, optional: false, done: true }]);
    expect(stats({ close, today: '2027-01-02' }).transfers).toEqual([]);
  });
});

describe('month recap', () => {
  const last = addMonths(now, -1);

  const settle = async (harness: RouterTestingHarness, data: Record<string, unknown>) => {
    const http = TestBed.inject(HttpTestingController);
    for (let i = 0; i < 8; i++) {
      harness.detectChanges();
      await new Promise((r) => setTimeout(r, 0));
      for (const req of http.match(() => true)) req.flush(data[req.request.url] as object);
    }
    harness.detectChanges();
  };

  it('opens from ?recap=1 while Month is open, clears the param and keeps amounts hidden', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'month', component: Month }]), provideHttpClient(), provideHttpClientTesting()] });
    const data = {
      ...responses(),
      '/api/summary': { spend: { [last]: { Kiosk: cell(12345) } }, income: {} },
      '/api/records': [row(1, { grp: 'Kiosk', dateUtc: `${last}-05T10:00:00Z` })],
      [`/api/month-close/${last}`]: close,
    };
    const harness = await RouterTestingHarness.create('/month');
    await settle(harness, data);
    const el = harness.routeNativeElement!;
    expect(el.querySelector('app-month-story')).toBeNull();

    hidden.set(true);
    try {
      await harness.navigateByUrl('/month?recap=1');
      // the recap loads its own data, which can outlast a fixed number of ticks
      await vi.waitFor(async () => { await settle(harness, data); expect(el.querySelector('app-month-story')).not.toBeNull(); }, { timeout: 4000 });
      await settle(harness, data);
      const story = el.querySelector('app-month-story')!;
      expect(story.querySelectorAll('.slide').length).toBeGreaterThan(3);
      expect(story.textContent).toContain('All transfers done');
      expect(story.textContent).toContain(fmt(0));
      expect(story.innerHTML).not.toMatch(/[€$]\s?\d/);
      expect(TestBed.inject(Router).url).toBe('/month');

      story.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
      await settle(harness, data);
      expect(el.querySelector('app-month-story')).toBeNull();

      // the picker stayed on the recapped month, which now offers the button
      [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Play recap')!.click();
      await settle(harness, data);
      expect(el.querySelector('app-month-story')).not.toBeNull();
    } finally {
      hidden.set(false);
    }
  });
});
