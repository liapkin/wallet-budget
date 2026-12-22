import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { athensDay } from '../../../shared/src/month.ts';
import type { PaydayPlan as Plan } from '../../../shared/src/payday.ts';
import { Api } from './api';
import { fmt } from './format';
import { PaydayPlan } from './payday-plan';
import { Toast } from './ui/toast';

const move = (key: Plan['transfers'][number]['key'], cents: number, wantedCents = cents) => ({ key, label: `Move ${key}`, from: 'Main', to: 'Savings', cents, wantedCents });
const plan = (over: Partial<Plan> = {}): Plan => ({
  paidOn: '2026-12-21', nextPayday: '2026-12-28', billsCents: 30000, bills: [{ day: '2026-12-23', label: 'Rent', cents: -30000, kind: 'bill' }],
  everydayCents: 20000, transfers: [move('emergency', 10000), move('sinking', 4000, 9000), move('invest', 0, 5000)], leftCents: 7000, shortCents: 0, ...over,
});
const before = () => {
  const [y, m] = athensDay().split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

describe('payday plan', () => {
  const toast = { show: vi.fn(), items: () => [] };

  async function show(p: Plan | null = plan(), auto = false, over: Record<string, unknown> = {}) {
    const api = {
      payday: vi.fn(async () => ({ account: 'Main', plan: p })),
      monthClose: vi.fn(async () => ({ transfers: [], done: ['old'] })),
      setMonthClose: vi.fn(async () => ({ done: [] })),
      ...over,
    };
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: api }, { provide: Toast, useValue: toast }] });
    const f = TestBed.createComponent(PaydayPlan);
    f.componentRef.setInput('auto', auto);
    const settle = async () => { for (let i = 0; i < 3; i++) { await f.whenStable(); f.detectChanges(); } };
    await settle();
    const el: HTMLElement = f.nativeElement;
    const tick = async () => { el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); await settle(); };
    return { el, api, tick, text: () => el.textContent!.replace(/\s+/g, ' ') };
  }

  it('splits the balance into bills, everyday spending, transfers and the rest', async () => {
    const { el, text } = await show();
    expect(text()).toContain(`Bills until Mon 28 Dec`);
    expect(text()).toContain('Rent');
    expect(text()).toContain('Everyday spending');
    expect(text()).toContain(`of ${fmt(9000)}`);
    expect(text()).toContain(fmt(71000)); // the balance
    expect(el.querySelectorAll('input[type="checkbox"]').length).toBe(2);
    expect(text()).not.toContain('Move invest');
    expect(text()).toContain('then tick them here');
  });

  it('says how much is missing instead of listing transfers', async () => {
    const { el, text } = await show(plan({ shortCents: 2500, leftCents: 0, transfers: [move('emergency', 0, 100)] }));
    expect(text()).toContain(`Short by ${fmt(2500)} before the next payday.`);
    expect(el.querySelector('input')).toBeNull();
    expect(text()).toContain(fmt(47500));
  });

  it.each([[null, false], [plan({ paidOn: null }), true]] as const)('renders nothing without a plan to show (%#)', async (p, auto) => {
    const { el } = await show(p, auto);
    expect(el.querySelector('section')).toBeNull();
  });

  it('shows by itself after payday, and always on request', async () => {
    expect((await show(plan(), true)).el.querySelector('section')).not.toBeNull();
  });

  it("ticks a transfer off in last month's close and reloads", async () => {
    const { api, tick } = await show();
    await tick();
    expect(api.monthClose).toHaveBeenCalledWith(before());
    expect(api.setMonthClose).toHaveBeenCalledWith(before(), ['old', 'emergency']);
    expect(api.payday).toHaveBeenCalledTimes(2);
  });

  it('unticks and says why when the tick cannot be saved', async () => {
    const { el, tick } = await show(plan(), false, { setMonthClose: vi.fn(async () => { throw { error: { error: 'No' } }; }) });
    await tick();
    expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    expect(toast.show).toHaveBeenCalledWith('No', 'err');
  });
});
