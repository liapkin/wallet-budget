import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, vi } from 'vitest';
import { hidden } from '../privacy';
import { deviceReducedMotion } from '../viewport';
import { PlaceScene } from './place';
import type { Place } from './place-types';
import { PlaceArt } from './places/art';

const bad = [NaN, -5, 0, 0.3, 1, 7, 500, Infinity];
const PLACES: Place[] = [
  ...bad.flatMap((v): Place[] => [
    { kind: 'networth', height: v },
    { kind: 'goals', progress: v },
    { kind: 'cash', stacks: v },
    { kind: 'records', receipts: v },
    { kind: 'budget', load: v },
    { kind: 'groceries', filled: v },
    { kind: 'recurring', days: [v] },
  ]),
  { kind: 'forecast', weather: 'storm' },
  { kind: 'forecast', weather: 'cloud' },
  { kind: 'forecast', weather: 'clear' },
  { kind: 'recurring', days: [] },
  { kind: 'recurring', days: [0, 3, 12, 20] },
  { kind: 'habits', days: [] },
  { kind: 'habits', days: [true, false, true, true, true, true, true] },
];

describe('place scene', () => {
  const put = vi.fn();
  const set = <T>(s: unknown, v: T) => (s as WritableSignal<T>).set(v);
  /** A canvas that records its frames; jsdom has no drawing and no layout. */
  const canDraw = () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: put,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(590);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(192);
  };

  beforeEach(() => {
    set(deviceReducedMotion, false);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setInterval', 'clearInterval', 'performance'] });
  });
  afterEach(() => {
    hidden.set(false);
    set(deviceReducedMotion, false);
    put.mockClear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function render(place: Place = { kind: 'cash', stacks: 6 }) {
    const f = TestBed.createComponent(PlaceScene);
    for (const [key, value] of Object.entries({ place, mood: 'worried', message: 'Cash is $15.', sub: 'Since $80 on Monday.' })) {
      f.componentRef.setInput(key, value);
    }
    f.detectChanges();
    TestBed.tick();
    const el = f.nativeElement as HTMLElement;
    return { f, el, canvas: el.querySelector('canvas')! };
  }

  it('speaks and names the scene without amounts, and without a canvas draws nothing', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(590);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(192);
    const { el, canvas } = render();
    expect(el.textContent).toContain('Cash is $15.');
    expect(el.textContent).toContain('Since $80 on Monday.');
    expect([canvas.getAttribute('role'), canvas.getAttribute('aria-label')]).toEqual(['img', 'Pip with coins on the quay.']);
    expect(() => canvas.click()).not.toThrow();
    expect(put).not.toHaveBeenCalled();
  });

  it('draws a neutral scene and says nothing of money when amounts are hidden', () => {
    canDraw();
    const shown = vi.spyOn(PlaceArt.prototype, 'show');
    hidden.set(true);
    const { el } = render();
    expect(el.textContent).toContain('Amounts are hidden.');
    expect(el.textContent).toContain('Pip is keeping the numbers safe.');
    expect(el.innerHTML).not.toMatch(/\$/);
    expect(shown.mock.calls.at(-1)!.slice(0, 2)).toEqual([{ kind: 'cash', stacks: 3 }, 'calm']);
  });

  it('keeps the picture and the message of pages without amounts, but drops the line under it', () => {
    canDraw();
    const shown = vi.spyOn(PlaceArt.prototype, 'show');
    hidden.set(true);
    const { el } = render({ kind: 'records', receipts: 4 });
    expect(el.textContent).toContain('Cash is $15.');
    expect(el.textContent).not.toContain('Monday');
    expect(shown.mock.calls.at(-1)!.slice(0, 2)).toEqual([{ kind: 'records', receipts: 4 }, 'worried']);
  });

  it('animates, and stops when destroyed', () => {
    canDraw();
    const { f } = render();
    put.mockClear();
    vi.advanceTimersByTime(1000);
    expect(put.mock.calls.length).toBeGreaterThan(8);
    expect(put.mock.calls.length).toBeLessThanOrEqual(16);
    f.destroy();
    put.mockClear();
    vi.advanceTimersByTime(1000);
    expect(put).not.toHaveBeenCalled();
  });

  it('stays still with reduced motion', () => {
    canDraw();
    set(deviceReducedMotion, true);
    const hop = vi.spyOn(PlaceArt.prototype, 'hop');
    const { canvas } = render();
    expect(put).toHaveBeenCalled();
    put.mockClear();
    canvas.click();
    vi.advanceTimersByTime(1000);
    expect(put).not.toHaveBeenCalled();
    expect(hop).not.toHaveBeenCalled();
  });

  it('draws every kind at any value, width and hour', () => {
    for (const [columns, rows] of [[160, 82], [186, 86], [325, 101], [520, 96], [1, 1]] as const) {
      const pixels = new Uint32Array(columns * rows);
      const art = new PlaceArt();
      art.resize(columns, rows, pixels);
      for (const [i, place] of PLACES.entries()) {
        art.show(place, 'calm', { season: (i % 4) as 0 | 1 | 2 | 3, tod: ((i >> 2) % 4) as 0 | 1 | 2 | 3 });
        art.hop();
        art.step(0.1);
        pixels.fill(0);
        art.render();
        // every pixel is painted: no gap at any edge
        expect(pixels.includes(0), `${JSON.stringify(place)} at ${columns}`).toBe(false);
      }
    }
  });
});
