import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { athensDay } from '../../../shared/src/month.ts';
import type { Config } from '../../../shared/src/types.ts';
import { Api } from './api';
import { BudgetEdit } from './budget-edit';
import { fmt } from './format';
import { config } from './testing/fixtures';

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
