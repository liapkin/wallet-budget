import { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { History } from './history';
import { mount } from './testing/fixtures';
import { phone } from './ui/viewport';

// jsdom has no canvas; chart rendering is not under test.
vi.mock('echarts/core', () => ({
  use() {}, registerTheme() {}, init: () => ({ setOption() {}, resize() {}, dispose() {} }),
}));

describe('History periods', () => {
  const set = (v: boolean) => (phone as WritableSignal<boolean>).set(v);
  afterEach(() => set(false));

  it('start closed on phones and open and close on tap', async () => {
    set(true);
    const el = await mount(History);
    const tr = el.querySelector('tbody tr') as HTMLElement;
    const button = tr.querySelector('button.period') as HTMLButtonElement;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    TestBed.tick();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(tr.classList).toContain('open');
    tr.click();
    TestBed.tick();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(tr.classList).not.toContain('open');
  });

  it('stay a plain table on desktop', async () => {
    const el = await mount(History);
    expect(el.querySelector('button.period')).toBeNull();
    (el.querySelector('tbody tr') as HTMLElement).click();
    TestBed.tick();
    expect(el.querySelector('tr.open')).toBeNull();
    expect(el.querySelector('thead')!.textContent).toContain('Total spend');
  });
});
