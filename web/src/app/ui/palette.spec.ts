import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { Api } from '../api';
import { athensDay } from '../../../../shared/src/month.ts';
import { fmt } from '../format';
import { matchEntries, Palette } from './palette';
import { hidden, togglePrivacy } from './privacy';
import { Refresh } from './refresh';

describe('matchEntries', () => {
  const entries = ['Add expense', 'Net worth', 'Work food', 'Food'].map((label) => ({ label }));
  const labels = (q: string) => matchEntries(entries, q).map((e) => e.label);

  it('needs every word, ignores case, puts prefix matches first', () => {
    expect(labels('FOOD')).toEqual(['Food', 'Work food']);
    expect(labels('wor net')).toEqual(['Net worth']);
    expect(labels('food zzz')).toEqual([]);
    expect(labels('  ')).toHaveLength(4);
  });
});

describe('palette', () => {
  beforeEach(() => {
    const p = HTMLDialogElement.prototype;
    p.showModal = function () { this.setAttribute('open', ''); };
    p.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
  });

  async function setup() {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Api, useValue: {
        meta: async () => ({ groups: ['Salary', 'Work food', 'Transfer'], excludedGroups: ['Transfer'] }),
        config: async () => ({ wallet: { incomeGroups: ['Salary'] } }),
      } }],
    });
    const f = TestBed.createComponent(Palette);
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    const ctrlK = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', ctrlKey: true, cancelable: true }));
    const settle = async () => { await f.whenStable(); f.detectChanges(); };
    const type = async (q: string) => {
      const input = el.querySelector('input')!;
      input.value = q;
      input.dispatchEvent(new Event('input'));
      await settle();
    };
    const key = (k: string) => el.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true }));
    const options = () => [...el.querySelectorAll('.label')].map((o) => o.textContent);
    ctrlK();
    await settle();
    return { f, el, ctrlK, settle, type, key, options };
  }

  it('toggles with Ctrl+K and navigates with the keyboard', async () => {
    const { el, ctrlK, type, key, options } = await setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const dialog = el.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    await type('wor');
    expect(options()).toEqual(['Work food', 'Net worth']);
    key('ArrowDown');
    key('ArrowDown');
    key('Enter');
    expect(navigate).toHaveBeenCalledWith(['/analysis', 'Work food'], { queryParams: undefined });
    expect(dialog.open).toBe(false);
    ctrlK();
    expect(dialog.open).toBe(true);
    ctrlK();
    expect(dialog.open).toBe(false);
  });

  it('offers spending groups only, and Fetch from Wallet only when it can run', async () => {
    const { settle, type, options, f } = await setup();
    const refresh = TestBed.inject(Refresh);
    expect(options()).not.toContain('Fetch from Wallet');
    expect(options()[0]).toBe('Add expense');
    refresh.demo.set(false);
    await settle();
    expect(options()).toContain('Fetch from Wallet');
    refresh.syncing.set(true);
    await settle();
    expect(options()).not.toContain('Fetch from Wallet');
    await type('salary');
    expect(options()).toEqual([]);
    expect(f.nativeElement.textContent).toContain('No matches');
    await type('transfer');
    expect(options()).toEqual([]);
  });

  it('stays closed over another open dialog', async () => {
    const { el, ctrlK } = await setup();
    ctrlK();
    const other = document.body.appendChild(document.createElement('dialog'));
    other.setAttribute('open', '');
    ctrlK();
    expect(el.querySelector('dialog')!.open).toBe(false);
    other.remove();
  });

  it('turns typed text into an add action, keeping note and amount out of the URL', async () => {
    const { type, key, options } = await setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await type('coffee 3,50 yesterday');
    expect(options()).toEqual([`Add expense: coffee, ${fmt(350)}, yesterday`]);
    await type('coffee 3.50');
    expect(options()[0]).toBe(`Add expense: coffee, ${fmt(350)}, today`);
    key('Enter');
    expect(navigate).toHaveBeenCalledWith(['/records'], { queryParams: { add: 1 }, state: { entry: { note: 'coffee', cents: 350, day: athensDay() } } });
  });

  it('names an older day and hides the amount when amounts are hidden', async () => {
    const { type, options } = await setup();
    await type('coffee 3.50 12/12/2020');
    expect(options()[0]).toBe(`Add expense: coffee, ${fmt(350)}, Sat 12 Dec 2020`);
    togglePrivacy();
    await type('coffee 3.50');
    expect(options()[0]).toContain('••••');
    if (hidden()) togglePrivacy();
  });

  it('opens the affordability check', async () => {
    const { type, key } = await setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await type('afford');
    key('Enter');
    expect(navigate).toHaveBeenCalledWith(['/forecast'], { queryParams: { afford: 1 } });
  });
});
