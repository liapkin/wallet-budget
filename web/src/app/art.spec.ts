import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { afterEach, beforeEach, vi } from 'vitest';
import { athensDay } from '../../../shared/src/month.ts';
import { config, mount } from './testing/fixtures';
import { HabitsComponent } from './habits';
import { jarLevel } from './ui/jar';
import { PALETTE } from './ui/pixels';
import * as village from './ui/village-sprites';
import { plantStage } from './ui/plant';
import { deviceReducedMotion } from './ui/viewport';

Object.defineProperty(navigator, 'serviceWorker', { value: { getRegistration: async () => undefined }, configurable: true });

describe('jar', () => {
  it('shows a stack once started and fills only at 100', () => {
    expect([0, 1, 50, 99, 100, 130].map(jarLevel)).toEqual([0, 1, 3, 5, 6, 6]);
  });
});

describe('village sprites', () => {
  it.each(Object.entries(village))('%s is rectangular and uses only known colours', (_name, sprite) => {
    const rows = sprite.trim().split('\n');
    expect(new Set(rows.map((r) => r.length)).size).toBe(1);
    expect([...new Set(rows.join(''))].filter((c) => c !== '.' && !(c in PALETTE))).toEqual([]);
  });
});

describe('plant', () => {
  it('grows at 1, 3, 7 and 21 days', () => {
    expect([0, 1, 2, 3, 6, 7, 20, 21].map(plantStage)).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
  });
});

describe('habits burst', () => {
  // burst() appends one coin layer to the body; jsdom needs animate to get that far
  let burst: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    // spec files share one environment, and some fake matchMedia before viewport.ts loads
    (deviceReducedMotion as WritableSignal<boolean>).set(false);
    Element.prototype.animate = () => ({ finished: Promise.resolve() }) as unknown as Animation;
    burst = vi.spyOn(document.body, 'append');
  });
  afterEach(() => {
    burst.mockRestore();
    delete (Element.prototype as Partial<Element>).animate;
  });

  it('fires only when a tap completes the last habit', async () => {
    const habits = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
    const el = await mount(HabitsComponent, { '/api/config': { ...config(), habits }, '/api/habits': [{ day: athensDay(), habit: 'a' }], '/api/push/key': { key: null } });
    const http = TestBed.inject(HttpTestingController);
    const tap = (name: string) => {
      el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.click();
      http.expectOne((r) => r.url.startsWith('/api/habits/')).flush(null);
      TestBed.tick();
    };
    expect(burst).not.toHaveBeenCalled();
    tap('A'); // unticks
    tap('B');
    expect(burst).not.toHaveBeenCalled();
    tap('A');
    expect(burst).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when everything is already done on load', async () => {
    await mount(HabitsComponent, { '/api/config': { ...config(), habits: [{ id: 'a', name: 'A' }] }, '/api/habits': [{ day: athensDay(), habit: 'a' }], '/api/push/key': { key: null } });
    expect(burst).not.toHaveBeenCalled();
  });
});
