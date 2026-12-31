import type { WritableSignal } from '@angular/core';
import { sheetSwipe } from './sheet';
import { narrow } from './viewport';

const small = narrow as WritableSignal<boolean>;
let stop: () => void;
let dialog: HTMLDialogElement;
let closed: number;

const touch = (type: string, el: Element, x: number, y: number, at: number) => {
  const e = new Event(type, { bubbles: true });
  Object.defineProperties(e, { touches: { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }, timeStamp: { value: at } });
  el.dispatchEvent(e);
};
const pull = (el: Element, dy: number, ms = 1000, dx = 0) => {
  touch('touchstart', el, 50, 100, 0);
  touch('touchmove', el, 50 + dx / 2, 100 + dy / 2, ms / 2);
  touch('touchmove', el, 50 + dx, 100 + dy, ms);
  touch('touchend', el, 0, 0, ms);
  vi.advanceTimersByTime(200);
};

describe('sheetSwipe', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    small.set(true);
    document.body.innerHTML = '<dialog open><div class="list"><p>row</p></div><input /></dialog>';
    dialog = document.querySelector('dialog')!;
    closed = 0;
    dialog.close = () => void closed++;
    stop = sheetSwipe();
  });
  afterEach(() => {
    stop();
    small.set(false);
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('closes on a long pull or a quick flick, and springs back otherwise', () => {
    const row = dialog.querySelector('p')!;
    pull(row, 40);
    expect([closed, dialog.style.transform]).toEqual([0, '']);
    pull(row, 120);
    expect([closed, dialog.style.transform]).toEqual([1, '']);
    pull(row, 50, 60);
    expect(closed).toBe(2);
  });

  it('leaves scrolling, sideways and upward moves, fields, full-screen dialogs and wide screens alone', () => {
    const row = dialog.querySelector('p')!;
    pull(row, 120, 1000, 300);
    pull(row, -120);
    pull(dialog.querySelector('input')!, 120);
    row.parentElement!.scrollTop = 10;
    pull(row, 120);
    row.parentElement!.scrollTop = 0;
    dialog.classList.add('full');
    pull(row, 120);
    dialog.classList.remove('full');
    small.set(false);
    pull(row, 120);
    expect(closed).toBe(0);
  });
});
