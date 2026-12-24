import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { athensDay } from '../../../shared/src/month.ts';
import { Api } from './api';
import { Cash } from './cash';
import { fmt, isoDay } from './format';
import { meta, row } from './testing/fixtures';

const now = new Date().toISOString();
const rec = (id: number, over: Record<string, unknown>) => row(id, { account: 'Cash', paymentType: 'CASH', dateUtc: now, ...over });
const records = [
  rec(1, { note: 'Bakery', amountCents: -500, grp: 'Groceries' }),
  rec(2, { note: '', amountCents: 5000, type: 'Income', grp: 'Cash withdrawal' }),
  rec(3, { note: 'Phone tap', amountCents: -900, paymentType: 'MOBILE_PAYMENT' }),
  rec(4, { note: 'To savings', amountCents: -2000, grp: 'Transfer' }),
];
const cash = (over = {}) => ({ hasAccount: true, walletCents: 7000, count: null, pocketCents: null, records, ...over });
const counted = { cents: 10000, at: '2026-03-10T12:30:40.000Z' };

async function show(data = cash(), gapCents: number | null = null, config: Record<string, unknown> = {}) {
  let stored = config;
  const api = {
    config: vi.fn(async () => structuredClone(stored)),
    saveConfig: vi.fn(async (next: Record<string, unknown>) => structuredClone((stored = next))),
    cash: async () => data,
    meta: async () => ({ ...meta, excludedGroups: ['Transfer', 'Cash withdrawal'] }),
    countCash: vi.fn(async (cents: number) => ({ ...data, count: { cents, at: counted.at }, pocketCents: cents, gapCents })),
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Api, useValue: api }] });
  const f = TestBed.createComponent(Cash);
  const settle = async () => { for (let i = 0; i < 3; i++) { await f.whenStable(); f.detectChanges(); } };
  await settle();
  const el: HTMLElement = f.nativeElement;
  const text = () => el.textContent!.replace(/\s+/g, ' ');
  const count = async (value: string) => {
    el.querySelector<HTMLInputElement>('input')!.value = value;
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    await settle();
  };
  const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!;
  return { el, api, text, count, button, settle };
}

describe('cash', () => {
  it('opens the entry form filled in from a saved button, writing nothing', async () => {
    const { el, api } = await show(cash(), null, { cashButtons: [{ label: 'Haircut', cents: 1500 }] });
    expect(el.querySelector('.quick form')).toBeNull();
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    el.querySelector<HTMLButtonElement>('.pick')!.click();
    expect(nav).toHaveBeenCalledWith(['/records'], {
      queryParams: { add: 1 },
      state: { account: 'Cash', entry: { cents: 1500, note: 'Haircut', day: athensDay() } },
    });
    expect(api.saveConfig).not.toHaveBeenCalled();
  });

  it('saves and removes a button, keeping the rest of the config', async () => {
    const { el, api, text, button, settle } = await show(cash(), null, { other: 1 });
    expect(text()).toContain('Save what you often pay in cash, such as a haircut, and add it with one tap.');
    const [label, amount] = el.querySelectorAll<HTMLInputElement>('.quick input');
    label!.value = ' Haircut ';
    amount!.value = '15';
    el.querySelector('.quick form')!.dispatchEvent(new Event('submit'));
    await settle();
    expect(api.saveConfig).toHaveBeenLastCalledWith({ other: 1, cashButtons: [{ label: 'Haircut', cents: 1500 }] });
    expect(el.querySelector('.pick')!.textContent).toContain(fmt(1500));
    button('Edit').click();
    await settle();
    el.querySelector<HTMLButtonElement>('[aria-label="Remove Haircut"]')!.click();
    await settle();
    expect(api.saveConfig).toHaveBeenLastCalledWith({ other: 1, cashButtons: [] });
    expect(el.querySelector('.pick')).toBeNull();
  });

  it("shows Wallet's balance until the first count", async () => {
    const { el, text } = await show();
    expect(el.querySelector('.big')!.textContent).toContain(fmt(7000));
    expect(text()).toContain("Wallet's balance");
    expect(text()).toContain('Count your cash once');
  });

  it('lists notes and coins by day with this month taken out and spent', async () => {
    const { el, text } = await show();
    expect(el.querySelectorAll('.day').length).toBe(1);
    expect(el.querySelector('.day h3')!.textContent).toBe(isoDay(athensDay()));
    expect(el.querySelectorAll('.day li').length).toBe(3);
    expect(text()).toContain('Withdrawal');
    expect(text()).not.toContain('Phone tap');
    const stats = [...el.querySelectorAll('.kpi .value')].map((v) => v.textContent!.trim());
    expect(stats).toEqual([fmt(5000), fmt(500)]);
  });

  it('counts, then offers the missing amount as an expense dated just before the count', async () => {
    const { api, text, count, button } = await show(cash({ count: counted, pocketCents: 10000 }), 300);
    expect(text()).toContain(`Counted ${fmt(10000)} on`);
    await count('97');
    expect(api.countCash).toHaveBeenCalledWith(9700);
    expect(text()).toContain(`${fmt(300)} less than expected`);
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    button('Add it as an expense').click();
    expect(nav).toHaveBeenCalledWith(['/records'], {
      queryParams: { add: 1 },
      state: { account: 'Cash', entry: { cents: 300, note: 'Cash not tracked', day: '2026-03-10', when: '2026-03-10T14:29' } },
    });
  });

  it('stays in place while the page loads again after a count', async () => {
    const { el, api, count } = await show();
    let answer!: (v: ReturnType<typeof cash>) => void;
    api.cash = () => new Promise((resolve) => { answer = resolve; });
    const card = el.querySelector('section.card');
    // the page is not stable until the new load is answered
    const counting = count('97');
    for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r)); TestBed.tick(); }
    expect(answer).toBeDefined();
    expect(el.querySelector('section.card')).toBe(card);
    expect(el.querySelector('.skeleton')).toBeNull();
    answer(cash({ count: counted, pocketCents: 9700 }));
    await counting;
    expect(el.querySelector('section.card')).toBe(card);
  });

  it.each([[-200, `${fmt(200)} more than expected`], [0, 'Matches.']])('says what a gap of %i means', async (gap, said) => {
    const { text, count } = await show(cash({ count: counted, pocketCents: 10000 }), gap);
    await count('1');
    expect(text()).toContain(said);
  });

  it('opens the add form with the Cash account', async () => {
    const { button } = await show();
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    button('Add cash expense').click();
    expect(nav).toHaveBeenCalledWith(['/records'], { queryParams: { add: 1 }, state: { account: 'Cash' } });
  });

  it('explains a missing Cash account', async () => {
    const { el, text } = await show(cash({ hasAccount: false, walletCents: null, records: [] }));
    expect(text()).toContain('No account named Cash in Wallet');
    expect(el.querySelector('a[href="/goals"]')).not.toBeNull();
    expect(el.querySelector('input')).toBeNull();
  });
});
