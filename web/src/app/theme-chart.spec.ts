import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Month } from './month';
import { midMonth, mount } from './testing/fixtures';
import { setTheme } from './ui/theme';

const { setOption } = vi.hoisted(() => ({ setOption: vi.fn() }));
// jsdom has no canvas; capture what the chart is given.
vi.mock('echarts/core', () => ({
  use() {}, registerTheme() {}, init: () => ({ setOption, resize() {}, dispose() {} }),
}));

describe('chart colours follow the theme', () => {
  afterEach(() => {
    setTheme('light');
    document.documentElement.style.removeProperty('--accent');
  });

  it('month chart recomputes its colours on theme toggle', () => midMonth(async () => {
    document.documentElement.style.setProperty('--accent', '#111111');
    await mount(Month);
    const accentOf = () => setOption.mock.lastCall![0].series[0].color;
    expect(accentOf()).toBe('#111111');

    document.documentElement.style.setProperty('--accent', '#222222');
    setTheme('dark');
    TestBed.tick();
    expect(accentOf()).toBe('#222222');
  }));
});
