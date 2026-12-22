import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Api, type CoreCandidates, type Row } from './api';
import { CoreLink } from './core-link';
import { fmt } from './format';
import { row } from './testing/fixtures';
import { Toast } from './ui/toast';
import { hidden } from './ui/privacy';

const rec = (id: number, over: Record<string, unknown> = {}) => row(id, { grp: 'Kiosk', ...over }) as Row;

describe('core link dialog', () => {
  let data: CoreCandidates;
  let api: { coreCandidates: ReturnType<typeof vi.fn>; setCore: ReturnType<typeof vi.fn>; setActual: ReturnType<typeof vi.fn> };
  const toast = { show: vi.fn() };

  beforeEach(() => {
    const p = HTMLDialogElement.prototype;
    p.showModal = function () { this.setAttribute('open', ''); };
    p.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
    toast.show.mockClear();
    data = { linked: [], suggested: [rec(1, { note: 'Maria cleaning', amountCents: -4000 })], others: [rec(2, { note: 'Bakery', amountCents: -350 })] };
    api = {
      coreCandidates: vi.fn(async () => structuredClone(data)),
      setCore: vi.fn(async (id: number, key: string | null) => {
        const all = [...data.linked, ...data.suggested, ...data.others];
        const r = all.find((x) => x.id === id)!;
        data = { ...data, linked: data.linked.filter((x) => x !== r), suggested: data.suggested.filter((x) => x !== r), others: data.others.filter((x) => x !== r) };
        (key ? data.linked : data.others).push(r);
      }),
      setActual: vi.fn(async () => {}),
    };
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }, { provide: Toast, useValue: toast }] });
  });
  afterEach(() => hidden.set(false));

  async function open(typed?: number, wallet = false) {
    const fixture = TestBed.createComponent(CoreLink);
    fixture.componentRef.setInput('line', { key: 'cleaner', label: 'Cleaner', wallet, plan: 8000 });
    fixture.componentRef.setInput('month', '2026-12');
    fixture.componentRef.setInput('actual', 4000);
    fixture.componentRef.setInput('typedCents', typed);
    const changed = vi.fn(), closed = vi.fn();
    fixture.componentInstance.changed.subscribe(changed);
    fixture.componentInstance.closed.subscribe(closed);
    document.body.appendChild(fixture.nativeElement);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 4; i++) { fixture.detectChanges(); await new Promise((r) => setTimeout(r, 0)); }
      TestBed.tick();
    };
    await settle();
    const section = (id: string) => el.querySelector(`[data-s="${id}"]`);
    const notes = (id: string) => [...(section(id)?.querySelectorAll('.note') ?? [])].map((n) => n.textContent);
    const button = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === text)!;
    const click = async (text: string) => { button(text).click(); await settle(); };
    const type = async (text: string) => {
      const input = el.querySelector<HTMLInputElement>('input[type="search"]')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await settle();
    };
    return { fixture, el, settle, section, notes, button, click, type, changed, closed };
  }

  it('shows the month, the total and only the sections that have rows', async () => {
    const { el, section } = await open();
    expect(api.coreCandidates).toHaveBeenCalledWith('2026-12', 'cleaner');
    expect(el.querySelector('dialog')!.open).toBe(true);
    expect(el.querySelector('h2')!.textContent).toBe('Cleaner, December 2026');
    expect(el.querySelector('.total')!.textContent).toContain(`${fmt(4000)} of ${fmt(8000)}`);
    expect(el.textContent).toContain('Linked transactions replace the fixed amount, and count nowhere else.');
    expect(section('linked')).toBeNull();
    expect(section('fed')).toBeNull();
    expect(section('suggested')!.textContent).toContain('Kiosk');
    expect(el.textContent).not.toContain('·');
  });

  it('lists fed records under their groups without a button', async () => {
    data.fed = [rec(9, { grp: 'Housing', note: 'Rent' })];
    const { section } = await open();
    expect(section('fed')!.querySelector('h3')!.textContent).toBe('From Housing');
    expect(section('fed')!.querySelector('button')).toBeNull();
  });

  it('links, refreshes, moves the row to Linked and back on unlink', async () => {
    const { el, notes, section, click, changed, closed } = await open();
    await click('Link');
    expect(api.setCore).toHaveBeenCalledWith(1, 'cleaner');
    expect(notes('linked')).toEqual(['Maria cleaning']);
    expect(section('suggested')).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(el.querySelector('dialog')!.open).toBe(true);
    // the suggested button is gone, so focus lands on the heading
    expect(document.activeElement).toBe(el.querySelector('h2'));

    await click('Unlink');
    expect(api.setCore).toHaveBeenLastCalledWith(1, null);
    expect(section('linked')).toBeNull();
    expect(notes('others')).toEqual(['Bakery', 'Maria cleaning']);
    expect(changed).toHaveBeenCalledTimes(2);
    await click('Close');
    expect(closed).toHaveBeenCalled();
  });

  it('disables the buttons while saving and shows the server message on failure', async () => {
    let fail!: (e: unknown) => void;
    api.setCore.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const { button, settle, notes, changed } = await open();
    button('Link').click();
    await settle();
    expect(button('Link').disabled).toBe(true);
    fail({ error: { error: 'only expenses can be linked' } });
    await settle();
    expect(toast.show).toHaveBeenCalledWith('only expenses can be linked', 'err');
    expect(button('Link').disabled).toBe(false);
    expect(notes('suggested')).toEqual(['Maria cleaning']);
    expect(changed).not.toHaveBeenCalled();
  });

  it('filters the other transactions by note, group and amount', async () => {
    data.others = [rec(2, { note: 'Bakery', amountCents: -350 }), rec(3, { note: 'Petrol', grp: 'Fuel', amountCents: -5000 })];
    const { notes, type, el } = await open();
    await type('bak');
    expect(notes('others')).toEqual(['Bakery']);
    await type('fuel');
    expect(notes('others')).toEqual(['Petrol']);
    await type('3,50');
    expect(notes('others')).toEqual(['Bakery']);
    await type('zzz');
    expect(notes('others')).toEqual([]);
    expect(el.textContent).toContain('No matches');
    // the other sections are not filtered
    expect(notes('suggested')).toEqual(['Maria cleaning']);
  });

  it('keeps hidden amounts out of the filter and off the screen', async () => {
    hidden.set(true);
    const { notes, type, el } = await open(4000);
    await type('3.50');
    expect(notes('others')).toEqual([]);
    expect(el.textContent).not.toMatch(/\d+\.\d\d(?!\d)\s|[€$]\s?\d/);
  });

  it('shows twenty others at a time', async () => {
    data.others = Array.from({ length: 45 }, (_, i) => rec(100 + i));
    const { notes, click, button } = await open();
    expect(notes('others')).toHaveLength(20);
    await click('Show more');
    expect(notes('others')).toHaveLength(40);
    await click('Show more');
    expect(notes('others')).toHaveLength(45);
    expect(button('Show more')).toBeUndefined();
  });

  it('says a typed amount is replaced once something is linked', async () => {
    const { el, click } = await open(4000);
    expect(el.querySelector('.replaced')).toBeNull();
    await click('Link');
    expect(el.querySelector('.replaced')!.textContent).toContain(`${fmt(4000)} typed by hand is not counted`);
    expect(el.querySelector('.notice')).toBeNull();
  });

  it('warns about typed cash on a fed line only next to linked records and clears it', async () => {
    const none = await open(4000, true);
    expect(none.el.querySelector('.notice')).toBeNull();
    await none.click('Link');
    expect(none.el.querySelector('.notice')!.textContent).toContain('probably counted twice');
    none.fixture.componentRef.setInput('typedCents', 1000);
    await none.settle();
    expect(none.el.querySelector('.notice')!.textContent).toContain(`You also typed ${fmt(1000)} of cash for this month, so it is counted on top.`);
    await none.click('Clear typed amount');
    expect(api.setActual).toHaveBeenCalledWith('2026-12', 'cleaner', null);
    expect(none.changed).toHaveBeenCalledTimes(2);
  });

  it('says so when there is nothing to link', async () => {
    data = { linked: [], suggested: [], others: [] };
    const { el } = await open();
    expect(el.querySelector('.empty')!.textContent).toContain('No transactions to link');
  });
});
