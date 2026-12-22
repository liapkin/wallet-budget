import { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { athensDay } from '../../../shared/src/month.ts';
import { Month } from './month';
import { config, mount, month, row, summary } from './testing/fixtures';
import { hidden } from './ui/privacy';
import { phone } from './ui/viewport';

const setPhone = (v: boolean) => (phone as WritableSignal<boolean>).set(v);

vi.mock('echarts/core', () => ({
  use() {}, registerTheme() {}, init: () => ({ setOption() {}, resize() {}, dispose() {} }),
}));

const notice = { key: 'rise', kind: 'rise', label: 'Gym', cents: 3000, refCents: 2500, day: `${month}-01`, group: 'Sport', month };
const inDays = (n: number) => new Date(Date.parse(athensDay(new Date().toISOString())) + n * 86_400_000).toISOString().slice(0, 10);
const forecast = { days: [], events: [], perDayCents: 0, nextPayday: '2026-12-28', safeCents: 4200, lowest: { day: '2026-12-27', cents: 4200 }, belowZeroDay: null };
const item = (merchant: string, days: number) => ({ merchant, note: merchant, group: 'Sport', cents: 1000, lastDay: inDays(days - 30), nextDay: inDays(days), count: 6, rise: null });
const bill = (label: string, days: number) => ({ label, cents: 9900, month: 1, day: 1, nextDay: inDays(days) });
const show = (over: Record<string, unknown> = {}) =>
  mount(Month, { '/api/notices': [], '/api/forecast': { account: null, forecast: null }, ...over });

describe('month', () => {
  afterEach(() => {
    hidden.set(false);
    setPhone(false);
  });

  const long = () => {
    const c = config();
    c.coreExpenses = Array.from({ length: 7 }, (_, i) => ({ ...c.coreExpenses[0]!, key: `k${i}`, label: `Line ${i}`, source: 'manual', standing: true }));
    const groups = c.wallet.groups.filter((g) => g !== 'Income' && !c.wallet.excludedGroups.includes(g)).slice(0, 8);
    return {
      '/api/config': c,
      '/api/summary': { spend: { [month]: Object.fromEntries(groups.map((g, i) => [g, { cents: 100 * (i + 1), count: 1 }])) }, income: {} },
      '/api/recurring': { items: [item('A', 1), item('B', 2), item('C', 3), item('D', 4), item('E', 5)], totalCents: 0 },
    };
  };
  const counts = (el: HTMLElement) => [el.querySelectorAll('.cols a.row[href^="/analysis/"]').length, el.querySelectorAll('.core .row').length, el.querySelectorAll('.due li').length];

  it('shows the whole group, core and due lists on the desktop without a button', async () => {
    const el = await show(long());
    expect(counts(el)).toEqual([8, 7, 5]);
    expect(el.querySelector('.more')).toBeNull();
  });

  it('shortens the lists on a phone until Show all is pressed', async () => {
    setPhone(true);
    const el = await show(long());
    expect(counts(el)).toEqual([6, 5, 3]);
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('.more')];
    expect(buttons.map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'false']);
    buttons.forEach((b) => b.click());
    TestBed.tick();
    expect(counts(el)).toEqual([8, 7, 3]);
    expect(buttons.map((b) => b.getAttribute('aria-expanded'))).toEqual(['true', 'true']);
  });

  it('shows the scene, the calendar and what is due next', async () => {
    const el = await show({ '/api/records': [row(1, { grp: 'Takeout' }), row(2, { grp: 'Takeout', amountCents: -750 })] });
    expect(el.querySelector('app-world .say p')!.textContent).toMatch(/budget/i);
    expect(el.querySelector('app-spend-calendar button[aria-label^="Sat 5 "], app-spend-calendar button[aria-label*=" 5 "]')!.getAttribute('aria-label')).toContain('€20.00');
    expect(el.querySelector('.due')!.textContent).toContain('Gym membership');
    expect(el.querySelector('.due a')!.getAttribute('href')).toBe('/recurring');
  });

  it('merges recurring items and yearly bills into the next five', async () => {
    const el = await show({
      '/api/recurring': {
        items: [item('D', 20), item('A', 1), item('F', 50), item('C', 10)],
        totalCents: 0,
        yearly: { bills: [bill('Too far', 61), bill('B', 5), bill('E', 30)] },
      },
    });
    expect([...el.querySelectorAll('.due .note')].map((x) => x.textContent)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(el.querySelector('.due h2')!.textContent).toBe('Coming up');
  });

  it('shows what is safe to spend, until payday or for 90 days', async () => {
    const el = await show({ '/api/recurring': { items: [], totalCents: 0 }, '/api/forecast': { account: 'Main', forecast } });
    const safe = el.querySelector('.due .safe')!;
    expect(safe.textContent!.trim()).toBe('Safe to spend until payday, Mon 28 Dec: €42.00');
    expect(safe.getAttribute('href')).toBe('/forecast');
    expect(safe.classList).not.toContain('err');
    TestBed.resetTestingModule();
    hidden.set(true);
    const short = await show({ '/api/forecast': { account: 'Main', forecast: { ...forecast, nextPayday: null, belowZeroDay: '2027-01-14' } } });
    expect(short.querySelector('.due .safe')!.textContent!.trim()).toBe('Safe to spend for the next 90 days: € ••••');
    expect(short.querySelector('.due .safe')!.classList).toContain('err');
  });

  it('shows what Pip noticed for the current month only', async () => {
    const el = await show({ '/api/notices': [notice] });
    expect(el.querySelector('app-notices')!.textContent).toContain('Pip noticed');
    el.querySelector<HTMLButtonElement>('button[aria-label="Previous month"]')!.click();
    TestBed.tick();
    expect(el.querySelector('app-notices')).toBeNull();
    expect(el.querySelector('.due')).toBeNull();
  });

  it('keeps core spend out of the calendar shading but lists it for the day', async () => {
    const el = await show({ '/api/records': [row(1, { grp: 'Housing' })] });
    const day = el.querySelector<HTMLButtonElement>('app-spend-calendar button[aria-label*=" 5 "]')!;
    expect(day.getAttribute('aria-label')).toContain('€0.00');
    day.click();
    TestBed.tick();
    expect(el.querySelector('app-spend-calendar .detail')!.textContent).toContain('Includes core lines.');
  });

  it('hides the due card when nothing is due or loading it failed', async () => {
    const el = await show({ '/api/recurring': { items: [], totalCents: 0 } });
    expect(el.querySelector('.due')).toBeNull();
  });

  it('bursts once when the last month-close transfer is ticked', async () => {
    const animate = vi.fn(() => ({ finished: Promise.resolve() }));
    const proto = Element.prototype as unknown as { animate?: unknown };
    const before = proto.animate;
    proto.animate = animate;
    const day = new Date();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 26, 12)) });
    try {
      const el = await show({
        '/api/summary': summary,
        [`/api/month-close/${month}`]: { transfers: [{ key: 'invest', label: 'Invest', from: 'Main', to: 'Broker', cents: 1000 }], done: [] },
      });
      expect(animate).not.toHaveBeenCalled();
      el.querySelector<HTMLInputElement>('input[aria-label="Done: Invest"]')!.click();
      expect(animate.mock.calls.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
      proto.animate = before;
    }
  });

  it('takes a linked record out of fun money and the pace', async () => {
    const c = config();
    c.allocation.funGroups = ['Kiosk'];
    c.allocation.funPerMonth = 10000;
    const el = await show({
      '/api/config': c,
      '/api/summary': { spend: { [month]: { Kiosk: { cents: 5000, count: 2 } } }, income: {}, linked: { [month]: { [c.coreExpenses[0]!.key]: { Kiosk: 4000 } } } },
      '/api/records': [row(1, { grp: 'Kiosk', amountCents: -4000, coreKey: c.coreExpenses[0]!.key }), row(2, { grp: 'Kiosk', amountCents: -1000 })],
    });
    const fun = [...el.querySelectorAll('.kpi')].find((k) => k.querySelector('.label')!.textContent === 'Fun left')!;
    expect(fun.textContent).toContain('€90.00');
    expect(el.querySelector('app-spend-calendar button[aria-label*=" 5 "]')!.getAttribute('aria-label')).toContain('€10.00');
  });

  // rent 500 typed, food 300 record-fed, fun 200; day 15 of the running month
  const judged = async (spend: Record<string, number>) => {
    const c = config();
    c.income.netSalaryPerMonth = 200000;
    c.coreExpenses = [
      { key: 'rent', label: 'Rent', plan: 50000, source: 'manual' },
      { key: 'food', label: 'Food', plan: 30000, source: 'wallet:Groceries' },
    ];
    c.allocation.funGroups = ['Kiosk'];
    c.allocation.funPerMonth = 20000;
    const [y, m] = month.split('-').map(Number);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.UTC(y!, m! - 1, 15, 12)) });
    try {
      const cells = Object.fromEntries(Object.entries(spend).map(([g, cents]) => [g, { cents, count: 1 }]));
      return await show({ '/api/config': c, '/api/summary': { spend: { [month]: cells }, income: {} } });
    } finally {
      vi.useRealTimers();
    }
  };
  const said = (el: HTMLElement) => [...el.querySelectorAll('app-world .say p, app-world .say small')].map((x) => x.textContent!.trim()).join(' | ');

  it('has Pip judge the whole month, not only fun', async () => {
    expect(said(await judged({ Groceries: 30000, Kiosk: 5000 }))).toContain("You're within budget, €150.00 free to spend.");
    TestBed.resetTestingModule();
    expect(said(await judged({ Groceries: 30000, Kiosk: 12000 }))).toContain('over budget.');
    TestBed.resetTestingModule();
    expect(said(await judged({ Gifts: 200000 }))).toContain('more than you earn.');
  });

  it('shows the Cash balance only when there is a Cash account', async () => {
    const cash = { id: 'c1', name: 'Cash', balanceCents: 4500, currency: 'EUR', updatedAt: `${month}-01T00:00:00Z` };
    expect((await show({ '/api/accounts': [cash] })).textContent).toContain('Cash €45.00');
    TestBed.resetTestingModule();
    expect((await show()).textContent).not.toContain('Cash €');
  });

  it('counts unplanned spend in the month card, as Pip does', async () => {
    const el = await judged({ Groceries: 30000, Kiosk: 15000, Gifts: 60000 });
    const big = el.querySelector('.kpi.big')!;
    expect(big.textContent).toContain('includes €600.00 unplanned');
    expect(big.querySelector('.progress i')!.classList).toContain('over');
    expect(said(el)).toContain('€550.00 over budget.');
  });

  it('names the reserved core costs that make Pip stricter than the card', async () => {
    const el = await judged({ Kiosk: 15000, Gifts: 10000 });
    expect(el.querySelector('.kpi.big')!.textContent).toContain('€300.00 core costs still to come');
    expect(said(el)).toContain('€50.00 over budget.');
  });

  it('gives away no amount through Pip when amounts are hidden', async () => {
    hidden.set(true);
    const el = await judged({ Gifts: 200000 });
    expect(el.querySelector('app-world')!.textContent).toContain('Amounts are hidden.');
    expect(el.querySelector('app-world')!.innerHTML).not.toMatch(/[€$]\s?\d/);
    expect(el.querySelector('.kpi.big')!.textContent).not.toMatch(/[€$]\s?\d/);
  });
});
