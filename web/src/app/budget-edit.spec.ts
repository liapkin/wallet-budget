import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { athensDay } from '../../../shared/src/month.ts';
import type { Config } from '../../../shared/src/types.ts';
import { Api } from './api';
import { BudgetEdit } from './budget-edit';
import { fmt } from './format';
import { config } from './testing/fixtures';
import { phone } from './ui/viewport';

describe('Budget tuning', () => {
  // complete months before the current Athens month, newest last
  const past = [3, 2, 1].map((n) => {
    const [y, m] = athensDay().split('-').map(Number) as [number, number];
    return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7);
  });
  let cfg: Config;
  let api: Record<string, any>;

  beforeEach(() => {
    cfg = config();
    cfg.coreExpenses = [
      { key: 'food', label: 'Food shop', plan: 10000, source: 'wallet:Groceries' },
      { key: 'rent', label: 'Rent', plan: 50000, source: 'manual' },
    ];
    cfg.allocation.funPerMonth = 0;
    cfg.allocation.funGroups = [];
    cfg.caps.takeoutPerMonth = 0;
    cfg.caps.kioskPerMonth = 0;
    cfg.wallet.completeFrom = null;
    const cells = { Groceries: { cents: 20000, count: 1 } };
    api = {
      config: async () => structuredClone(cfg),
      saveConfig: vi.fn(),
      summary: vi.fn(async () => ({ spend: Object.fromEntries([...past, athensDay().slice(0, 7)].map((m) => [m, cells])), income: {} })),
      actuals: async () => ({}),
    };
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: api }] });
  });

  async function mount() {
    const fixture = TestBed.createComponent(BudgetEdit);
    for (let i = 0; i < 3; i++) { fixture.detectChanges(); await fixture.whenStable(); }
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    return { fixture, el, component: fixture.componentInstance as any, card: () => el.querySelector('app-tuning section') };
  }

  it('never suggests a lower core plan: cash may have no record', async () => {
    const { fixture, component, card } = await mount();
    component.edit((c: Config) => (c.coreExpenses.find((l) => l.label === 'Food shop')!.plan = 50000));
    fixture.detectChanges();
    expect(card()).toBeNull();
  });

  it('suggests only lines with real actuals and writes into the draft without saving', async () => {
    const { fixture, el, component, card } = await mount();
    // rent is typed by hand and nothing was typed, so its months are assumed
    expect([...card()!.querySelectorAll('li strong')].map((n) => n.textContent)).toEqual(['Food shop']);
    expect(card()!.textContent).toContain(`Plan ${fmt(10000)}, you usually spend ${fmt(20000)}`);
    expect(card()!.textContent).toContain(`${fmt(10000)} less than now`);
    const button = card()!.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe(`Use ${fmt(20000)} for Food shop`);
    button.click();
    fixture.detectChanges();
    expect(component.draft().coreExpenses[0].plan).toBe(20000);
    expect(component.dirty()).toBe(true);
    expect(api['saveConfig']).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(el.querySelector('.savebar')).not.toBeNull();
  });

  it('ignores months before the records are complete', async () => {
    cfg.wallet.completeFrom = past[1]!;
    const { card } = await mount();
    expect(card()).toBeNull();
  });

  it('shows no card when the data cannot be loaded', async () => {
    api['summary'].mockRejectedValue(new Error('offline'));
    const { el, card } = await mount();
    expect(card()).toBeNull();
    expect(el.querySelector('h1')!.textContent).toBe('Budget');
  });
});

describe('Budget screen on a phone', () => {
  const setPhone = (on: boolean) => (phone as WritableSignal<boolean>).set(on);
  afterEach(() => setPhone(false));

  async function mount() {
    const cfg = config();
    cfg.coreExpenses = [{ key: 'rent', label: 'Rent', plan: 50000, source: 'manual' }];
    cfg.wallet.merchantKeywords = Array.from({ length: 12 }, (_, i) => ({ keyword: 'shop' + i, group: cfg.wallet.groups[0]! }));
    const api = { config: async () => structuredClone(cfg), summary: async () => ({ spend: {}, income: {} }), actuals: async () => ({}) };
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: api }] });
    const fixture = TestBed.createComponent(BudgetEdit);
    const settle = async () => { for (let i = 0; i < 3; i++) { fixture.detectChanges(); await fixture.whenStable(); } fixture.detectChanges(); };
    await settle();
    const el: HTMLElement = fixture.nativeElement;
    const words = () => [...el.querySelectorAll<HTMLInputElement>('input[aria-label="Keyword"]')].map((i) => i.value);
    const click = async (text: string) => { [...el.querySelectorAll('button')].find((b) => b.textContent!.trim().startsWith(text))!.click(); await settle(); };
    return { el, settle, words, click };
  }

  it('keeps the allocation bar style away from the tables', async () => {
    const { el } = await mount();
    expect(el.querySelector('[aria-label="Allocation of salary"]')!.classList.contains('stack')).toBe(false);
  });

  it('opens one core line and collapses the group lists', async () => {
    setPhone(true);
    const { el, settle } = await mount();
    expect([...el.querySelectorAll('details')].some((d) => d.open)).toBe(false);
    const more = el.querySelector<HTMLButtonElement>('button[aria-label="Details of Rent"]')!;
    more.click();
    await settle();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(more.closest('tr')!.classList.contains('open')).toBe(true);
  });

  it('shortens the keyword list but shows a new one', async () => {
    setPhone(true);
    const { words, click } = await mount();
    expect(words()).toHaveLength(9);
    await click('Add keyword');
    expect(words().at(-1)).toBe('');
    await click('Show all 13');
    expect(words()).toHaveLength(13);
  });

  it('shows everything on a wide screen', async () => {
    const { el, words } = await mount();
    expect(words()).toHaveLength(12);
    expect([...el.querySelectorAll('details')].every((d) => d.open)).toBe(true);
    expect(el.querySelector('button[aria-label="Details of Rent"]')).toBeNull();
  });
});

describe('Budget group limits', () => {
  const api = () => ({ config: async () => config(), saveConfig: vi.fn(), summary: async () => ({ spend: {}, income: {} }), actuals: async () => ({}) });

  async function mount() {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: api() }] });
    const fixture = TestBed.createComponent(BudgetEdit);
    const settle = async () => { for (let i = 0; i < 3; i++) { fixture.detectChanges(); await fixture.whenStable(); } };
    await settle();
    return { component: fixture.componentInstance as any, el: fixture.nativeElement as HTMLElement, settle };
  }

  it('offers only spending groups without a limit, then adds, edits and drops the key when empty', async () => {
    const { component, el, settle } = await mount();
    const offered = () => component.limitGroups().map((o: { value: string }) => o.value);
    const cfg = component.draft();
    for (const g of ['Takeout', 'Kiosk', 'Income', ...cfg.wallet.excludedGroups, ...cfg.wallet.incomeGroups]) expect(offered()).not.toContain(g);
    const group = offered()[0];
    component.limitGroup.set(group);
    component.limitTyped.set('50');
    component.addLimit();
    await settle();
    expect(component.draft().caps.groups).toEqual({ [group]: 5000 });
    expect(offered()).not.toContain(group);
    const input = el.querySelector<HTMLInputElement>(`input[aria-label="Limit for ${group}"]`)!;
    input.value = '0';
    input.dispatchEvent(new Event('change'));
    expect(input.value).toBe('50');
    el.querySelector<HTMLButtonElement>(`button[aria-label="Remove the limit for ${group}"]`)!.click();
    await settle();
    expect(component.draft().caps).not.toHaveProperty('groups');
    expect(component.dirty()).toBe(false);
  });
});
