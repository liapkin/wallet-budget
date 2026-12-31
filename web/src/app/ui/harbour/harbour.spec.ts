import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, vi } from 'vitest';
import type { HarbourSlot } from '../../../../../shared/src/harbour.ts';
import type { Mood } from '../../../../../shared/src/mood.ts';
import { hidden } from '../privacy';
import { deviceReducedMotion, phone } from '../viewport';
import { Harbour } from './harbour';
import { tallLayout, wideLayout } from './layout';
import { HarbourScene, reachOf } from './scene';

const state: Mood = { sky: 'day', weather: 'storm', season: 'winter', pip: 'sad', purse: 0 };
const months: HarbourSlot[] = Array.from({ length: 12 }, (_, i) => {
  const month = `2026-${String(i + 1).padStart(2, '0')}`;
  if (i === 2) return { month, look: 'site', level: 'over', day: 10, days: 31 };
  if (i === 1) return { month, look: 'empty' };
  return { month, look: i ? 'red' : 'good' };
});

describe('harbour', () => {
  const put = vi.fn();
  const set = <T>(s: unknown, v: T) => (s as WritableSignal<T>).set(v);
  /** A canvas that records its frames; jsdom has no drawing and no layout. */
  const canDraw = () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: put,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  };

  beforeEach(() => {
    // other spec files fake matchMedia before viewport.ts loads
    set(deviceReducedMotion, false);
    set(phone, false);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setInterval', 'clearInterval', 'performance'] });
  });
  afterEach(() => {
    hidden.set(false);
    set(deviceReducedMotion, false);
    set(phone, false);
    localStorage.removeItem('harbour-expanded');
    put.mockClear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function render() {
    const f = TestBed.createComponent(Harbour);
    for (const [key, value] of Object.entries({ state, months, month: '2026-01', message: 'Fun money is over by $160.46.', sub: '9 days left.' })) {
      f.componentRef.setInput(key, value);
    }
    f.detectChanges();
    TestBed.tick();
    const el = f.nativeElement as HTMLElement;
    return { f, el, canvas: el.querySelector('canvas')! };
  }
  /** Clicks the canvas at an art pixel of the 500 x 224 view that 1000 CSS pixels give. */
  const tap = (canvas: HTMLCanvasElement, x: number, y: number) => canvas.dispatchEvent(new MouseEvent('click', { clientX: x * 2, clientY: y * 2 }));

  it('speaks and labels the town, and without a canvas draws nothing', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    const { el, canvas } = render();
    expect(el.textContent).toContain('over by $160.46');
    expect(el.textContent).toContain('9 days left.');
    expect(canvas.getAttribute('role')).toBe('img');
    expect(canvas.getAttribute('aria-label')).toContain('Pip is by the house for January 2026');
    expect(canvas.getAttribute('aria-label')).toContain('February 2026 empty');
    expect(() => tap(canvas, 10, 10)).not.toThrow();
    el.querySelector<HTMLButtonElement>('button[aria-label="Pip"]')!.click();
    expect(put).not.toHaveBeenCalled();
  });

  it('gives nothing away when amounts are hidden', () => {
    const shown = vi.spyOn(HarbourScene.prototype, 'show');
    hidden.set(true);
    const { el, canvas } = render();
    expect(el.textContent).toContain('Amounts are hidden.');
    expect(el.innerHTML).not.toContain('160');
    expect(canvas.getAttribute('aria-label')).not.toMatch(/budget|tight|spent|January/);
    const picture = shown.mock.calls.at(-1)![0];
    expect(picture).toMatchObject({ weather: 'sun', pip: 'calm', reach: 0.6 });
    expect([...new Set(picture.slots.map((s) => (s.look === 'site' ? s.level : s.look)))].sort()).toEqual(['empty', 'good']);
  });

  it('picks the month of a tapped house or sign, and nothing for an empty plot', () => {
    canDraw();
    const { f, canvas } = render();
    const picked = vi.fn();
    f.componentInstance.pick.subscribe(picked);
    const scene = new HarbourScene();
    scene.resize('wide', 500, 224, 48, 2, new Uint32Array(500 * 224));
    scene.show({ slots: months, selected: 0, weather: 'sun', pip: 'calm', clock: { season: 1, tod: 1 }, reach: 1 });
    /** The first pixel that lands on a house, searching the view. */
    const spot = (index: number) => {
      for (let y = 223; y > 0; y--) {
        for (let x = 0; x < 500; x++) {
          const hit = scene.hit(x, y);
          if (hit?.kind === 'house' && hit.index === index) return [x, y] as const;
        }
      }
      return null;
    };
    tap(canvas, ...spot(3)!);
    expect(picked).toHaveBeenLastCalledWith('2026-04');
    expect(spot(1)).toBeNull();
  });

  it('animates only while the tab is visible, and stops when destroyed', () => {
    canDraw();
    const { f } = render();
    put.mockClear();
    vi.advanceTimersByTime(1000);
    expect(put.mock.calls.length).toBeGreaterThan(8);
    expect(put.mock.calls.length).toBeLessThanOrEqual(16);

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    put.mockClear();
    vi.advanceTimersByTime(1000);
    expect(put).not.toHaveBeenCalled();

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(200);
    expect(put).toHaveBeenCalled();
    f.destroy();
    put.mockClear();
    vi.advanceTimersByTime(1000);
    expect(put).not.toHaveBeenCalled();
  });

  it('draws still frames with reduced motion, anew when the inputs change', () => {
    canDraw();
    set(deviceReducedMotion, true);
    const step = vi.spyOn(HarbourScene.prototype, 'step');
    const { f } = render();
    expect(put).toHaveBeenCalled();
    put.mockClear();
    vi.advanceTimersByTime(1000);
    expect(put).not.toHaveBeenCalled();
    f.componentRef.setInput('month', '2026-04');
    f.detectChanges();
    TestBed.tick();
    expect(put).toHaveBeenCalled();
    expect(step).not.toHaveBeenCalled();
  });

  it('keeps the viewed month and Pip in a short phone view, with the newest quarter on the quay', () => {
    const scene = new HarbourScene();
    scene.resize('tall', 190, 125, 40, 11, new Uint32Array(190 * 125));
    const look = (selected: number) => scene.show({ slots: months, selected, weather: 'sun', pip: 'calm', clock: { season: 1, tod: 1 }, reach: 1 });
    const visible = (index: number) => {
      for (let y = 0; y < 125; y++) for (let x = 0; x < 190; x++) {
        const hit = scene.hit(x, y);
        if (hit?.kind === 'house' && hit.index === index) return true;
      }
      return false;
    };
    look(11);
    expect([visible(9), visible(11), visible(0)]).toEqual([true, true, false]);
    for (let month = 0; month < 12; month++) {
      look(month);
      scene.moor();
      const pip = scene.pipBox();
      expect(visible(month)).toBe(months[month]!.look !== 'empty');
      expect(pip.y >= 0 && pip.y + pip.height <= 125 && pip.x >= 0 && pip.x + pip.width <= 190, `Pip at month ${month}`).toBe(true);
    }
  });

  it('flies one more pennant for each week won in a row, up to what the boat can carry', () => {
    const drawn = (pennants?: number) => {
      const pixels = new Uint32Array(500 * 224);
      const scene = new HarbourScene();
      scene.resize('wide', 500, 224, 48, 2, pixels);
      scene.show({ slots: months, selected: 0, weather: 'sun', pip: 'calm', clock: { season: 1, tod: 1 }, reach: 1, pennants });
      scene.render();
      return pixels;
    };
    const none = drawn();
    const changed = (n: number) => drawn(n).filter((p, i) => p !== none[i]).length;
    expect([0, 1, 3].map(changed)).toEqual([0, 7, 21]);
    expect(changed(9)).toBe(changed(7));
  });

  it('glides to another month in a short view and lets Pip leap there', () => {
    const scene = new HarbourScene();
    scene.resize('wide', 396, 115, 40, 11, new Uint32Array(396 * 115));
    const look = (selected: number) => scene.show({ slots: months, selected, weather: 'sun', pip: 'calm', clock: { season: 1, tod: 1 }, reach: 1 });
    look(11);
    const quay = scene.buffer.oy;
    const start = scene.pipBox();
    look(5);
    expect([scene.buffer.oy, scene.pipBox()]).toEqual([quay, start]);
    scene.step(0.1);
    const mid = scene.buffer.oy;
    for (let i = 0; i < 40; i++) scene.step(0.1);
    expect(mid).toBeLessThan(quay);
    expect(scene.buffer.oy).toBeLessThan(mid);
    const pip = scene.pipBox();
    expect(pip.y >= 0 && pip.y + pip.height <= 115).toBe(true);
  });

  it('stands Pip on the terrace of a house up the hill, never past its edge', () => {
    for (const [shape, layout, columns, rows] of [['wide', wideLayout(), 396, 224], ['tall', tallLayout(11), 196, 242]] as const) {
      const scene = new HarbourScene();
      scene.resize(shape, columns, rows, rows - layout.sea, 11, new Uint32Array(columns * rows));
      for (const [month, spot] of layout.spots.entries()) {
        if (!spot.e) continue;
        scene.show({ slots: months, selected: month, weather: 'sun', pip: 'calm', clock: { season: 1, tod: 1 }, reach: 1 });
        scene.moor();
        const pip = scene.pipBox();
        expect([pip.x >= spot.x - 5, pip.x + pip.width <= spot.x + 38 + 1, pip.y + pip.height], `${shape} ${month}`).toEqual([true, true, layout.sea - 6 - spot.e]);
      }
    }
  });

  it('opens the whole town on a wide screen, offers it on a phone and remembers the choice', () => {
    expect(render().el.querySelector('.extent')!.getAttribute('aria-expanded')).toBe('true');
    set(phone, true);
    const { el } = render();
    const button = el.querySelector<HTMLButtonElement>('.extent')!;
    expect([button.textContent!.trim(), button.getAttribute('aria-expanded')]).toEqual(['Bigger', 'false']);
    button.click();
    TestBed.tick();
    expect([button.textContent!.trim(), button.getAttribute('aria-expanded')]).toEqual(['Smaller', 'true']);
    expect(localStorage.getItem('harbour-expanded')).toBe('1');
    expect(render().el.querySelector('.extent')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('measures the lighthouse by the finished months only', () => {
    expect(reachOf([{ month: 'm', look: 'good' }, { month: 'm', look: 'red' }, { month: 'm', look: 'empty' }, months[2]!])).toBe(0.5);
    expect(reachOf([{ month: 'm', look: 'empty' }])).toBe(0.6);
  });
});
