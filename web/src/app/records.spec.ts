import { provideHttpClient } from '@angular/common/http';
import { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { Location } from '@angular/common';
import { RouterTestingHarness } from '@angular/router/testing';
import { athensDay } from '../../../shared/src/month.ts';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { Api } from './api';
import { Records } from './records';
import { config, mount, row } from './testing/fixtures';
import { Refresh } from './ui/refresh';
import { Toast } from './ui/toast';
import { phone } from './ui/viewport';

describe('Records Wallet guard', () => {
  const api = {
    meta: async () => ({ groups: [], excludedGroups: [], accounts: [], months: [] }),
    accounts: async () => [], walletCategories: async () => [], records: async () => [],
    addRecord: vi.fn(async () => ({})),
  };

  beforeEach(() => {
    localStorage.setItem('addToWallet', '1');
    api.addRecord.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        { provide: Api, useValue: api },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) }, queryParamMap: of(convertToParamMap({})) } },
        { provide: Router, useValue: { navigate: async () => true, currentNavigation: () => null } },
      ],
    });
  });

  afterEach(() => localStorage.removeItem('addToWallet'));

  it('keeps saved Wallet preference but submits demo additions locally', async () => {
    TestBed.inject(Refresh).demo.set(true);
    const fixture = TestBed.createComponent(Records);
    fixture.detectChanges();
    const component = fixture.componentInstance as any;
    expect(component.toWallet()).toBe(false);

    const form = fixture.nativeElement.querySelector('dialog form') as HTMLFormElement;
    (form.elements.namedItem('amount') as HTMLInputElement).value = '12.34';
    (form.elements.namedItem('note') as HTMLInputElement).value = 'Lunch';
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    dialog.close ??= () => {};
    await component.add({ preventDefault: () => {}, target: form });

    expect(component.draft()).toBeNull();
    expect(api.addRecord).toHaveBeenCalledWith(expect.objectContaining({ amount: '12.34', note: 'Lunch', account: 'Manual' }));
    const payload = (api.addRecord.mock.calls as unknown as [Record<string, unknown>][])[0][0];
    expect(payload).not.toHaveProperty('toWallet');
    expect(payload).not.toHaveProperty('accountId');
    expect(payload).not.toHaveProperty('categoryId');
    expect(fixture.nativeElement.textContent).not.toContain('Also add to Wallet');
  });
});

describe('Records quick entry and group guess', () => {
  const entry = { note: 'coffee', cents: 350, day: '2026-01-05' };
  const toast = { show: vi.fn(), items: () => [] };
  let api: Record<string, any>;

  beforeEach(() => {
    const p = HTMLDialogElement.prototype;
    p.showModal = function () { this.setAttribute('open', ''); };
    p.close = function () { this.removeAttribute('open'); };
    toast.show.mockClear();
    api = {
      meta: async () => ({ groups: [], excludedGroups: [], accounts: [], months: [] }),
      accounts: async () => [{ id: 'a1', name: 'Main', balanceCents: 0, currency: 'EUR', updatedAt: '' }],
      walletCategories: async () => [{ id: 'c1', name: 'Cafe', parent: '' }, { id: 'c2', name: 'Fuel', parent: '' }],
      records: async () => [],
      shownConfig: async () => ({ wallet: { groups: ['Takeout', 'Groceries'] } }),
      suggest: vi.fn(async () => ({ group: 'Takeout', category: 'Cafe' })),
      addRecord: vi.fn(async () => ({ id: 9, grp: 'Other' })),
      setGroup: vi.fn(async () => ({})),
    };
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'records', component: Records }]), { provide: Api, useValue: api }, { provide: Toast, useValue: toast }],
    });
  });

  async function open(state?: object) {
    const harness = await RouterTestingHarness.create('/records');
    const component = harness.routeDebugElement!.componentInstance as any;
    const el = harness.routeNativeElement!;
    const settle = async () => { for (let i = 0; i < 3; i++) { await harness.fixture.whenStable(); harness.detectChanges(); } };
    await settle();
    if (state) {
      await TestBed.inject(Router).navigate(['/records'], { queryParams: { add: 1 }, state });
      await settle();
    }
    const field = (name: string) => el.querySelector<HTMLInputElement>(`dialog input[name="${name}"]`)!;
    const typeNote = async (text: string) => {
      field('note').value = text;
      field('note').dispatchEvent(new Event('change'));
      await settle();
    };
    const submit = async () => {
      field('amount').value ||= '2';
      await component.add({ preventDefault() {}, target: el.querySelector('dialog form') });
      await settle();
    };
    return { component, el, settle, field, typeNote, submit };
  }

  it('prefills from router state once and leaves the URL clean', async () => {
    const { component, el, field, settle } = await open({ entry });
    expect(el.querySelector('dialog')!.open).toBe(true);
    expect(field('amount').value).toBe('3.50');
    expect(field('note').value).toBe('coffee');
    expect(component.when()).toBe('2026-01-05T12:00');
    expect(el.querySelector<HTMLButtonElement>('dialog button.primary')!.disabled).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/records');
    expect((TestBed.inject(Location).getState() as any)?.entry).toBeUndefined();

    el.querySelector('dialog')!.close();
    component.openAdd();
    await settle();
    expect(field('amount').value).toBe('');
    expect(field('note').value).toBe('');
    await TestBed.inject(Router).navigate(['/records'], { queryParams: { add: 1 } });
    await settle();
    expect(field('note').value).toBe('');
  });

  it('walks through every cost that was said, on the cash account, saving only on Add', async () => {
    api['meta'] = async () => ({ groups: [], excludedGroups: [], accounts: ['Cash'], months: [], voice: true });
    TestBed.inject(Refresh).voice.set(true);
    const { component, el, settle, field, submit } = await open();
    expect(el.querySelector('dialog app-mic')).toBeTruthy();
    component.openAdd();
    component.onHeard({ text: 'Laiki 25, coffee 3, kiosk 5 by card' });
    await settle();
    expect(api['addRecord']).not.toHaveBeenCalled();
    expect([field('note').value, field('amount').value]).toEqual(['Laiki', '25.00']);
    expect(el.querySelector('dialog h2')!.textContent).toContain('1 of 3');
    expect(el.querySelector('.heard')!.textContent).toContain('counts it twice');
    await submit();
    expect(api['addRecord'].mock.calls[0][0]).toMatchObject({ amount: '25', note: 'Laiki', account: 'Cash', type: 'Expenses' });
    expect([field('note').value, field('amount').value]).toEqual(['coffee', '3.00']);
    expect(el.querySelector('dialog')!.open).toBe(true);
    component.next(); // Skip
    await settle();
    expect(field('note').value).toBe('kiosk');
    await submit();
    expect(api['addRecord']).toHaveBeenCalledTimes(2);
    expect(el.querySelector('dialog')!.open).toBe(false);
  });

  it('takes the spelling of past records for a cost that was said, not for a typed one', async () => {
    api['suggest'].mockImplementation(async () => ({ group: 'Takeout', category: null, name: 'Iron Temple' }));
    const { component, settle, field, typeNote } = await open();
    component.openAdd();
    await typeNote('iron temble');
    expect(field('note').value).toBe('iron temble');
    component.onHeard({ text: 'iron temble 15' });
    await settle();
    expect([field('note').value, field('amount').value, component.addGroup()]).toEqual(['Iron Temple', '15.00', 'Takeout']);
  });

  it('puts words without an amount in the note, and hides the microphone without the service', async () => {
    const { component, el, settle, field } = await open();
    expect(el.querySelector('app-mic')).toBeNull();
    component.openAdd();
    component.onHeard({ text: 'hello there', other: 'barbell 15' });
    await settle();
    expect([field('note').value, field('amount').value]).toEqual(['hello there', '']);
    el.querySelector<HTMLButtonElement>('button.heard')!.click();
    await settle();
    expect([field('note').value, field('amount').value]).toEqual(['barbell', '15.00']);
    expect(el.querySelector('button.heard')!.textContent).toContain('hello there');
    component.openAdd();
    await settle();
    expect(el.querySelector('.heard')).toBeNull();
  });

  it('shows the time again when the form is opened twice in one minute', async () => {
    const { component, el, settle } = await open();
    const time = () => el.querySelector<HTMLInputElement>('dialog app-date-time input')!.value;
    const first = time();
    expect(first).not.toBe('');
    el.querySelector('dialog')!.close();
    component.openAdd();
    await settle();
    expect(time()).not.toBe('');
  });

  it('takes the account and the exact time asked for, and picks its Wallet twin', async () => {
    localStorage.setItem('addToWallet', '1');
    api['accounts'] = async () => [{ id: 'a1', name: 'Main', balanceCents: 0, currency: 'EUR', updatedAt: '' }, { id: 'a2', name: 'Cash', balanceCents: 0, currency: 'EUR', updatedAt: '' }];
    const { component, el, settle } = await open();
    TestBed.inject(Refresh).demo.set(false);
    await TestBed.inject(Router).navigate(['/records'], { queryParams: { add: 1 }, state: { account: 'Cash', entry: { ...entry, when: '2026-01-05T14:29' } } });
    await settle();
    expect(el.querySelector('dialog')!.open).toBe(true);
    expect(component.when()).toBe('2026-01-05T14:29');
    expect(component.addAccount()).toBe('Cash');
    expect(component.walletAcc()).toBe('a2');
    localStorage.removeItem('addToWallet');
  });

  it('uses the current time for a purchase made today', async () => {
    const { component } = await open({ entry: { ...entry, day: athensDay() } });
    expect(component.when().slice(0, 10)).toBe(athensDay());
  });

  it('preselects the guess and sets the group after adding', async () => {
    TestBed.inject(Refresh).demo.set(false);
    const { component, el, submit } = await open({ entry });
    expect(api['suggest']).toHaveBeenCalledWith('coffee');
    expect(component.addGroup()).toBe('Takeout');
    expect(component.walletCat()).toBe('c1');
    expect(el.textContent).toContain('Guessed from your past records');
    await submit();
    expect(api['addRecord']).toHaveBeenCalledTimes(1);
    expect(api['setGroup']).toHaveBeenCalledWith(9, 'Takeout');
  });

  it('keeps a manual choice over the guess', async () => {
    const { component, typeNote, submit } = await open();
    component.openAdd();
    component.pickedGroup.set('');
    component.walletCat.set('c2');
    component.catPicked = true;
    await typeNote('coffee');
    expect(component.addGroup()).toBe('');
    expect(component.walletCat()).toBe('c2');
    await submit();
    expect(api['setGroup']).not.toHaveBeenCalled();
  });

  it('ignores a late guess for an older note', async () => {
    let late!: (v: unknown) => void;
    api['suggest'].mockImplementationOnce(() => new Promise((r) => (late = r)));
    const { component, typeNote, settle } = await open();
    component.openAdd();
    await typeNote('cof');
    await typeNote('bread');
    late({ group: 'Groceries', category: null });
    await settle();
    expect(component.addGroup()).toBe('Takeout');
  });

  it('reports a failed group change without adding twice', async () => {
    api['setGroup'].mockRejectedValueOnce(new Error('offline'));
    const { el, submit } = await open({ entry });
    await submit();
    expect(api['addRecord']).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith('Record added, but the group was not set', 'err');
    expect(el.querySelector('dialog')!.open).toBe(false);
  });

  it('shows the group and guessed category in the Wallet review', async () => {
    TestBed.inject(Refresh).demo.set(false);
    TestBed.inject(Refresh).currencyLocked.set(false);
    localStorage.setItem('addToWallet', '1');
    const { component, el, submit } = await open({ entry });
    expect(component.toWallet()).toBe(true);
    await submit();
    expect(api['addRecord']).not.toHaveBeenCalled();
    expect(el.querySelector('.review')!.textContent).toContain('Takeout');
    expect(el.querySelector('.review')!.textContent).toContain('Cafe');
    localStorage.removeItem('addToWallet');
  });
});

describe('Records phone layout', () => {
  const set = (v: boolean) => (phone as WritableSignal<boolean>).set(v);
  afterEach(() => set(false));

  it('has one account filter and expands a record on tap', async () => {
    set(true);
    const el = await mount(Records);
    expect(el.querySelectorAll('.top [aria-label="Account"]')).toHaveLength(1);
    expect(el.querySelector('.export')!.textContent).toContain('Export CSV');
    const tr = el.querySelector('tbody tr') as HTMLElement;
    expect(tr.getAttribute('aria-expanded')).toBe('false');
    tr.click();
    TestBed.tick();
    expect(tr.getAttribute('aria-expanded')).toBe('true');
    expect(tr.classList).toContain('open');
  });
});

describe('Records core link badge', () => {
  it('names the linked core line next to the group', async () => {
    const line = config().coreExpenses[0]!;
    const el = await mount(Records, { '/api/records': [row(1, { coreKey: line.key }), row(2)] });
    const badges = [...el.querySelectorAll('.badge.core')].map((b) => b.textContent);
    expect(badges).toEqual([`Core: ${line.label}`]);
  });
});

describe('Records add form opened from another screen', () => {
  const open = async (from: string) => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    const nothing = async () => [];
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(), provideRouter([{ path: 'records', component: Records }, { path: 'month', children: [] }]),
      { provide: Api, useValue: { meta: async () => ({ groups: [], excludedGroups: [], accounts: [], months: [] }), accounts: nothing, walletCategories: nothing, records: nothing, shownConfig: async () => config() } },
    ] });
    const harness = await RouterTestingHarness.create(from);
    await harness.navigateByUrl('/records?add=1');
    await harness.fixture.whenStable();
    const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);
    harness.fixture.nativeElement.querySelector('dialog').dispatchEvent(new Event('close'));
    return back;
  };

  it('goes back there when it closes', async () => {
    expect(await open('/month')).toHaveBeenCalledTimes(1);
  });

  it('stays when Records was already open', async () => {
    expect(await open('/records')).not.toHaveBeenCalled();
  });
});
