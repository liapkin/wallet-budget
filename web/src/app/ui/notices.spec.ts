import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import type { Notice } from '../../../../shared/src/notices.ts';
import { Api } from '../api';
import { Notices, sentence } from './notices';
import { hidden } from './privacy';
import { Toast } from './toast';

const n = (kind: Notice['kind'], over: Partial<Notice> = {}): Notice =>
  ({ key: kind, kind, label: 'Gym', cents: 3000, refCents: 2500, day: '2026-12-12', group: 'Sport', month: '2026-12', ...over });

const settle = async () => {
  for (let i = 0; i < 3; i++) {
    TestBed.tick();
    await new Promise((r) => setTimeout(r, 0));
  }
};

async function render(list: Notice[] | Error, dismissNotice = vi.fn(async (_key: string) => {}), brief = false) {
  const notices = () => (list instanceof Error ? Promise.reject(list) : Promise.resolve(list));
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }]), { provide: Api, useValue: { notices, dismissNotice } }] });
  const fixture = TestBed.createComponent(Notices);
  fixture.componentRef.setInput('brief', brief);
  const el = fixture.nativeElement as HTMLElement;
  document.body.append(el);
  await settle();
  return { el, dismissNotice };
}

const buttons = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>('li:not(.notice-leave) button')];

describe('notices', () => {
  afterEach(() => {
    hidden.set(false);
    document.body.innerHTML = '';
  });

  it.each([
    [n('short', { day: '2027-01-14' }), 'Money may run out on Thu 14 Jan, before payday.'],
    [n('twice', { day: '2026-12-19' }), 'Charged twice? Gym, €30.00, Sat 19 Dec.'],
    [n('limit', { label: 'Sport' }), 'Sport is at €30.00 of its €25.00 limit.'],
    [n('missing'), 'Gym has not been paid yet. It was due Sat 12 Dec.'],
    [n('rise'), 'Gym went up from €25.00 to €30.00.'],
    [n('large'), 'Gym was €30.00. Sport payments are usually about €25.00.'],
    [n('new'), 'New monthly charge: Gym, €30.00.'],
    [n('hot'), 'Sport is at €30.00. By this day it is usually about €25.00.'],
    [n('yearly', { day: '2027-01-15' }), 'Gym, €30.00, is due Fri 15 Jan.'],
    [n('recap', { month: '2026-11' }), 'Your November recap is ready.'],
  ])('words %o', (notice, text) => {
    expect(sentence(notice)).toBe(text);
  });

  it('shows only the most urgent notice when brief, with the rest behind Show all', async () => {
    const { el } = await render([n('short'), n('twice'), n('rise')], undefined, true);
    expect(el.querySelectorAll('li').length).toBe(1);
    expect(el.textContent).toContain('Money may run out');
    const more = el.querySelector<HTMLButtonElement>('button.more')!;
    expect([more.textContent!.trim(), more.getAttribute('aria-expanded')]).toEqual(['Show all', 'false']);
    more.click();
    TestBed.tick();
    expect(el.querySelectorAll('li').length).toBe(3);
    expect(more.getAttribute('aria-expanded')).toBe('true');
  });

  it('drops the heading row when brief until Show all, and still moves on after Dismiss', async () => {
    const { el } = await render([n('short'), n('twice')], undefined, true);
    const head = el.querySelector('.card-head')!;
    expect(el.querySelector('section')!.getAttribute('aria-label')).toBe('Pip noticed');
    expect(head.classList).toContain('quiet');
    el.querySelector<HTMLButtonElement>('button.more')!.click();
    TestBed.tick();
    expect(head.classList).not.toContain('quiet');
    el.querySelector<HTMLButtonElement>('button.more')!.click();
    TestBed.tick();
    buttons(el)[0]!.click();
    await settle();
    expect(el.textContent).toContain('Charged twice?');
  });

  it('has no Show all for a single notice', async () => {
    const { el } = await render([n('short')], undefined, true);
    expect(el.querySelector('button.more')).toBeNull();
  });

  it('links each row to where it can be checked', async () => {
    const { el } = await render([n('short'), n('twice'), n('missing'), n('hot'), n('recap', { month: '2026-11' })]);
    expect([...el.querySelectorAll('a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
      ['See forecast', '/forecast'],
      ['Check records', '/records?month=2026-12'],
      ['See recurring', '/recurring'],
      ['See Sport', '/analysis/Sport?month=2026-12'],
      ['Play recap', '/month?recap=1&month=2026-11'],
    ]);
  });

  it.each([['empty', []], ['failed', new Error('down')]])('renders nothing when %s', async (_, list) => {
    const { el } = await render(list as Notice[] | Error);
    expect(el.textContent!.trim()).toBe('');
  });

  it('dismisses a row and keeps focus nearby', async () => {
    const { el, dismissNotice } = await render([n('short'), n('rise'), n('new')]);
    buttons(el)[1]!.click();
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Dismiss: New monthly charge: Gym, €30.00.');
    await settle();
    expect(dismissNotice).toHaveBeenCalledWith('rise');
    expect(buttons(el).length).toBe(2);
    buttons(el)[1]!.click();
    expect(document.activeElement!.getAttribute('aria-label')).toContain('Money may run out');
    await settle();
    buttons(el)[0]!.click();
    await settle();
    expect(buttons(el).length).toBe(0);
    expect(document.activeElement).toBe(el.querySelector('h2'));
  });

  it('puts the row back and says so when dismissing fails', async () => {
    const { el } = await render([n('rise'), n('new')], vi.fn(async () => Promise.reject({ error: { error: 'No luck' } })));
    buttons(el)[0]!.click();
    await settle();
    expect(buttons(el).length).toBe(2);
    expect(el.querySelector('li span')!.textContent).toContain('went up');
    expect(TestBed.inject(Toast).items()).toEqual([expect.objectContaining({ msg: 'No luck', kind: 'err' })]);
  });

  it('dismisses the recap notice when it is played', async () => {
    const { el, dismissNotice } = await render([n('recap', { key: 'recap:2026-11', month: '2026-11' })]);
    el.querySelector('a')!.click();
    expect(dismissNotice).toHaveBeenCalledWith('recap:2026-11');
  });

  it('hides amounts', async () => {
    hidden.set(true);
    const { el } = await render([n('rise')]);
    expect(el.textContent).toContain('Gym went up from € •••• to € ••••.');
    expect(el.querySelector('button')!.getAttribute('aria-label')).not.toContain('25');
  });
});
