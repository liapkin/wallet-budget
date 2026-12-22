import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Month } from './month';
import { mount, month, row, summary } from './testing/fixtures';

vi.mock('echarts/core', () => ({
  use() {}, registerTheme() {}, init: () => ({ setOption() {}, resize() {}, dispose() {} }),
}));

describe('month', () => {
  it('shows the scene, the calendar and what is due next', async () => {
    const el = await mount(Month, { '/api/records': [row(1, { grp: 'Takeout' }), row(2, { grp: 'Takeout', amountCents: -750 })] });
    expect(el.querySelector('app-world .say p')!.textContent).toMatch(/fun/i);
    expect(el.querySelector('app-spend-calendar button[aria-label^="Sat 5 "], app-spend-calendar button[aria-label*=" 5 "]')!.getAttribute('aria-label')).toContain('€20.00');
    expect(el.querySelector('.due')!.textContent).toContain('Gym membership');
    expect(el.querySelector('.due a')!.getAttribute('href')).toBe('/recurring');
  });

  it('keeps core spend out of the calendar shading but lists it for the day', async () => {
    const el = await mount(Month, { '/api/records': [row(1, { grp: 'Housing' })] });
    const day = el.querySelector<HTMLButtonElement>('app-spend-calendar button[aria-label*=" 5 "]')!;
    expect(day.getAttribute('aria-label')).toContain('€0.00');
    day.click();
    TestBed.tick();
    expect(el.querySelector('app-spend-calendar .detail')!.textContent).toContain('Includes core lines.');
  });

  it('hides the due card when nothing is due or loading it failed', async () => {
    const el = await mount(Month, { '/api/recurring': { items: [], totalCents: 0 } });
    expect(el.querySelector('.due')).toBeNull();
  });

  it('bursts once when the last month-close transfer is ticked', async () => {
    const animate = vi.fn(() => ({ finished: Promise.resolve() }));
    const proto = Element.prototype as unknown as { animate?: unknown };
    const before = proto.animate;
    proto.animate = animate;
    const day = new Date();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 26, 12)) });
    try {
      const el = await mount(Month, {
        '/api/summary': summary,
        [`/api/month-close/${month}`]: { transfers: [{ key: 'invest', label: 'Invest', from: 'Main', to: 'Broker', cents: 1000 }], done: [] },
      });
      expect(animate).not.toHaveBeenCalled();
      el.querySelector<HTMLInputElement>('input[aria-label="Done: Invest"]')!.click();
      expect(animate.mock.calls.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
      proto.animate = before;
    }
  });
});
