import { getDebugNode, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { athensDay } from '../../../shared/src/month.ts';
import { Month, monthTab, spendingMore } from './month';
import { Api } from './api';
import { addMonths, monthLabel } from './format';
import { Harbour } from './ui/harbour/harbour';
import { config, mount, month, row, summary, midMonth } from './testing/fixtures';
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
    monthTab.set('spending');
    spendingMore.set(false);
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
  const counts = (el: HTMLElement) => [el.querySelectorAll('a.row[href^="/analysis/"]').length, el.querySelectorAll('.core .row').length, el.querySelectorAll('.due li').length];

  it('shows the whole group, core and due lists on the desktop without a button', async () => {
    const el = await show(long());
    expect(counts(el)).toEqual([8, 7, 5]);
    expect(el.querySelector('.more')).toBeNull();
  });

  const tab = (el: HTMLElement, name: string) => {
    [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent!.trim() === name)!.click();
    TestBed.tick();
  };
  const titles = (el: HTMLElement) => [...el.querySelectorAll('h2, .kpi .label')].map((x) => x.textContent!.trim()).filter((t) => t !== 'Pip noticed');
  const expand = (el: HTMLElement) => {
    const b = el.querySelector<HTMLButtonElement>('[role="tabpanel"] .more')!;
    expect(b.getAttribute('aria-expanded')).toBe('false');
    b.click();
    TestBed.tick();
    expect(b.getAttribute('aria-expanded')).toBe('true');
  };

  it('shortens the lists on a phone until Show all is pressed', async () => {
    setPhone(true);
    const el = await show(long());
    expect(counts(el)).toEqual([4, 0, 3]);
    expand(el);
    expect(counts(el)).toEqual([8, 0, 3]);
    tab(el, 'Plan');
    expect(counts(el)).toEqual([0, 5, 3]);
    expand(el);
    expect(counts(el)).toEqual([0, 7, 3]);
  });

  const full = () => ({
    ...long(),
    '/api/forecast': { account: 'Main', forecast },
    '/api/records': [row(1, { grp: 'Takeout', account: 'Main' })],
  });

  it('keeps the phone head short and shows only the chosen tab', async () => {
    setPhone(true);
    const el = await show(full());
    const head = ['Spend this month', 'Fun left', 'Safe to spend', 'Coming up'];
    expect(titles(el)).toEqual([...head, expect.any(String), 'Spend by group']);
    expect(el.querySelector('.due .safe')).toBeNull();
    const safe = el.querySelector('a.kpi')!;
    expect(safe.getAttribute('href')).toBe('/forecast');
    expect(safe.textContent).toContain('€42.00');
    expect(safe.textContent).toContain('until payday, Mon 28 Dec');
    tab(el, 'Plan');
    expect(titles(el)).toEqual([...head, 'Core lines', 'Takeout', 'Left over so far']);
    tab(el, 'Money');
    expect(titles(el)).toEqual([...head, 'Money & goals']);
  });

  it('keeps the rest of the spending behind one button', async () => {
    setPhone(true);
    const button = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>('[role="tabpanel"] button')].find((b) => /on spending/.test(b.textContent!))!;
    const el = await show(full());
    expect([button(el).textContent!.trim(), button(el).getAttribute('aria-expanded')]).toEqual(['More on spending', 'false']);
    button(el).click();
    TestBed.tick();
    expect(button(el).getAttribute('aria-expanded')).toBe('true');
    expect(titles(el).slice(-3)).toEqual(['Discretionary spend vs pace', 'Spend by account', 'Latest records']);
    TestBed.resetTestingModule();
    expect(button(await show(full())).getAttribute('aria-expanded')).toBe('true');
  });

  it('puts the numbers before the notice on a phone', async () => {
    setPhone(true);
    const el = await show({ ...full(), '/api/notices': [notice] });
    const order = [...el.querySelectorAll('app-harbour, .hero, app-notices, .due, .tabs')].map((x) => x.classList.contains('hero') ? 'hero' : x.classList.contains('due') ? 'due' : x.classList.contains('tabs') ? 'tabs' : x.tagName.toLowerCase());
    expect(order.slice(0, 5)).toEqual(['app-harbour', 'hero', 'app-notices', 'due', 'tabs']);
  });

  it('moves between tabs with the arrow keys and remembers the tab', async () => {
    setPhone(true);
    const el = await show(full());
    document.body.append(el);
    const tabs = () => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const selected = () => tabs().map((t) => t.getAttribute('aria-selected'));
    const press = (key: string) => {
      el.querySelector('[role="tablist"]')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      TestBed.tick();
    };
    expect(selected()).toEqual(['true', 'false', 'false']);
    press('ArrowLeft');
    expect(selected()).toEqual(['false', 'false', 'true']);
    expect(document.activeElement).toBe(tabs()[2]);
    press('ArrowRight');
    press('ArrowRight');
    expect(selected()).toEqual(['false', 'true', 'false']);
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    el.remove();
    TestBed.resetTestingModule();
    const again = await show(full());
    expect(again.querySelector('[role="tab"][aria-selected="true"]')!.textContent!.trim()).toBe('Plan');
  });

  it('keeps every card and no tabs on the desktop', async () => {
    const el = await show(full());
    expect(el.querySelector('[role="tablist"]')).toBeNull();
    expect(el.querySelector('a.kpi')).toBeNull();
    expect(titles(el)).toEqual(['Spend this month', 'Fun left', 'Takeout', 'Left over so far', 'Discretionary spend vs pace', expect.any(String), 'Coming up', 'Money & goals', 'Spend by group', 'Core lines', 'Spend by account', 'Latest records']);
  });

  it("offers last month's recap from the current month when it has spend", async () => {
    const [y, m] = month.split('-').map(Number);
    const last = new Date(Date.UTC(y!, m! - 2, 1)).toISOString().slice(0, 7);
    const link = (el: HTMLElement) => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === "Play last month's recap");
    expect(link(await show())).toBeUndefined();
    TestBed.resetTestingModule();
    const el = await show({ '/api/summary': { spend: { [last]: { Kiosk: { cents: 100, count: 1 } } }, income: {} } });
    const before = el.querySelector('.page-head')!.textContent;
    link(el)!.click();
    TestBed.tick();
    expect(el.querySelector('app-month-story')).toBeTruthy();
    expect(before).toContain("Play last month's recap");
    expect(el.querySelector('.kpi .label')!.textContent).toBe('Spend this month');
  });

  it('shows the scene, the calendar and what is due next', async () => {
    const el = await show({ '/api/records': [row(1, { grp: 'Takeout' }), row(2, { grp: 'Takeout', amountCents: -750 })] });
    expect(el.querySelector('app-harbour .say p')!.textContent).toMatch(/budget/i);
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

  it('keeps core spend out of the calendar shading but lists it for the day', () => midMonth(async () => {
    const el = await show({ '/api/records': [row(1, { grp: 'Housing' })] });
    const day = el.querySelector<HTMLButtonElement>('app-spend-calendar button[aria-label*=" 5 "]')!;
    expect(day.getAttribute('aria-label')).toContain('€0.00');
    day.click();
    TestBed.tick();
    expect(el.querySelector('app-spend-calendar .detail')!.textContent).toContain('Includes core lines');
  }));

  it('hides the due card when nothing is due or loading it failed', async () => {
    const el = await show({ '/api/recurring': { items: [], totalCents: 0 } });
    expect(el.querySelector('.due')).toBeNull();
  });

  it('bursts once when the last month-close transfer is ticked', async () => {
    const animate = vi.fn(() => ({ finished: Promise.resolve() }));
    const proto = Element.prototype as unknown as { animate?: unknown };
    const before = proto.animate;
    proto.animate = animate;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(`${month}-26T12:00:00Z`) });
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

  it('keeps a one-off purchase out of fun money, the spend and the pace, and names it', async () => {
    const c = config();
    c.allocation.funGroups = ['Kiosk'];
    c.allocation.funPerMonth = 10000;
    c.allocation.oneOffFrom = 10000;
    const el = await show({
      '/api/config': c,
      '/api/summary': { spend: { [month]: { Kiosk: { cents: 41000, count: 2 } } }, income: {}, big: { [month]: { Kiosk: 40000 } } },
      '/api/records': [row(1, { grp: 'Kiosk', amountCents: -40000 }), row(2, { grp: 'Kiosk', amountCents: -1000 })],
    });
    const fun = [...el.querySelectorAll('.kpi')].find((k) => k.querySelector('.label')!.textContent === 'Fun left')!;
    expect(fun.textContent).toContain('€90.00');
    expect(el.textContent).toContain('plus €400.00 one-off, from the sinking fund');
    expect(el.querySelector('app-spend-calendar button[aria-label*=" 5 "]')!.getAttribute('aria-label')).toContain('€10.00');
  });

  it('leaves a fun group that feeds a core line out of fun money and the pace', async () => {
    const c = config();
    c.coreExpenses = [{ key: 'snacks', label: 'Snacks', plan: 5000, source: 'wallet:Kiosk' }];
    c.allocation.funGroups = ['Kiosk', 'Takeout'];
    c.allocation.funPerMonth = 10000;
    const el = await show({
      '/api/config': c,
      '/api/summary': { spend: { [month]: { Kiosk: { cents: 4000, count: 1 }, Takeout: { cents: 1000, count: 1 } } }, income: {} },
      '/api/records': [row(1, { grp: 'Kiosk', amountCents: -4000 }), row(2, { grp: 'Takeout', amountCents: -1000 })],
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
  const said = (el: HTMLElement) => [...el.querySelectorAll('app-harbour .say p, app-harbour .say small')].map((x) => x.textContent!.trim()).join(' | ');

  it('has Pip judge the whole month, not only fun', async () => {
    expect(said(await judged({ Groceries: 30000, Kiosk: 5000 }))).toContain("You're within budget, €150.00 free to spend.");
    TestBed.resetTestingModule();
    expect(said(await judged({ Groceries: 30000, Kiosk: 12000 }))).toContain('over budget.');
    TestBed.resetTestingModule();
    expect(said(await judged({ Gifts: 200000 }))).toContain('more than you earn.');
  });

  const cash = (over: Record<string, unknown>) => ({ '/api/cash': { hasAccount: true, walletCents: 4500, count: null, pocketCents: null, records: [], ...over } });
  const cashLink = (el: HTMLElement) => el.querySelector('a[href="/cash"]');

  it('shows the Cash pocket, else the Wallet balance, linking to Cash', async () => {
    expect(cashLink(await show(cash({})))!.textContent).toBe('Cash €45.00');
    TestBed.resetTestingModule();
    expect(cashLink(await show(cash({ pocketCents: 2000 })))!.textContent).toBe('Cash €20.00');
    TestBed.resetTestingModule();
    expect(cashLink(await show(cash({ hasAccount: false })))).toBeNull();
  });

  const scene = (el: HTMLElement) => el.querySelector('app-harbour')!;
  const houses = (el: HTMLElement) => scene(el).querySelector('canvas')!.getAttribute('aria-label')!;

  it('gives the harbour a house per month, without asking for anything more', async () => {
    const spent = { [month]: { Gifts: { cents: 200000, count: 1 } } };
    const el = await show({ '/api/summary': { spend: spent, income: {} } });
    const name = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    expect(houses(el)).toContain(`${name(month)} being built`);
    expect(houses(el)).toContain(`${name(addMonths(month, -1))} empty`);
    expect(houses(el)).toContain(`Pip is by the house for ${name(month)}`);
  });

  it('shows the month the harbour picks, as the month control does', async () => {
    const el = await show();
    const picked = addMonths(month, -1);
    (getDebugNode(scene(el))!.componentInstance as Harbour).pick.emit(picked);
    TestBed.tick();
    expect(el.querySelector('app-month-picker .lbl')!.textContent!.trim()).toBe(monthLabel(picked));
  });

  it('counts unplanned spend in the month card, as Pip does', async () => {
    const el = await judged({ Groceries: 30000, Kiosk: 15000, Gifts: 60000 });
    const big = el.querySelector('.kpi.big')!;
    expect(big.textContent).toContain('includes €600.00 unplanned');
    expect(big.querySelector('.progress i')!.classList).toContain('over');
    expect(said(el)).toContain('€550.00 over budget.');
  });

  it('starts the month at zero: a cost nobody entered yet is still to come, not spent', async () => {
    const c = config();
    c.coreExpenses = [{ ...c.coreExpenses[0]!, key: 'soap', label: 'Soap', plan: 3000, source: 'manual', standing: true }];
    const el = await show({ '/api/config': c, '/api/summary': { spend: {}, income: {} } });
    const big = el.querySelector('.kpi.big')!;
    expect(big.querySelector('.value')!.textContent).toContain('0.00');
    expect(big.querySelector('.value')!.textContent).not.toContain('30.00');
    expect(big.textContent).toContain('€30.00 core costs still to come');
  });

  it('names the reserved core costs that make Pip stricter than the card', async () => {
    const el = await judged({ Kiosk: 15000, Gifts: 10000 });
    expect(el.querySelector('.kpi.big')!.textContent).toContain('€800.00 core costs still to come');
    expect(said(el)).toContain('€50.00 over budget.');
  });

  it('gives away no amount through Pip when amounts are hidden', async () => {
    hidden.set(true);
    const el = await judged({ Gifts: 200000 });
    expect(el.querySelector('app-harbour')!.textContent).toContain('Amounts are hidden.');
    expect(el.querySelector('app-harbour')!.innerHTML).not.toMatch(/[€$]\s?\d/);
    expect(el.querySelector('.kpi.big')!.textContent).not.toMatch(/[€$]\s?\d/);
  });
});
