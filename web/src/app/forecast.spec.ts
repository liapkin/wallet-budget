import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';
import { allocation } from '../../../shared/src/budget.ts';
import type { Forecast as Data } from '../../../shared/src/forecast.ts';
import { Api } from './api';
import { Forecast } from './forecast';
import { fmt } from './format';
import { config, mount } from './testing/fixtures';
import { hidden, togglePrivacy } from './ui/privacy';

// the chart library loads lazily, so the call can come after the screen has settled
const charted = () => vi.waitFor(() => { expect(setOption).toHaveBeenCalled(); return setOption.mock.lastCall![0]; });
const { setOption } = vi.hoisted(() => ({ setOption: vi.fn() }));
vi.mock('echarts/core', () => ({
  use() {}, registerTheme() {}, init: () => ({ setOption, resize() {}, dispose() {} }),
}));

const data = (over: Partial<Data> = {}): Data => ({
  days: [{ day: '2026-12-22', cents: 500_000 }, { day: '2026-12-23', cents: 400_000 }, { day: '2026-12-28', cents: 700_000 }],
  events: [{ day: '2026-12-23', label: 'Rent', cents: -100_000, kind: 'bill' }, { day: '2026-12-28', label: 'Salary', cents: 300_000, kind: 'income' }],
  perDayCents: 2100,
  nextPayday: '2026-12-28',
  safeCents: 400_000,
  lowest: { day: '2026-12-23', cents: 400_000 },
  belowZeroDay: null,
  ...over,
});

const show = (forecast: Data | null = data(), account: string | null = 'Main') => mount(Forecast, { '/api/forecast': { account, forecast } });
const kpi = (el: HTMLElement, i: number) => el.querySelectorAll('.kpi')[i]!;
const fun = allocation(config()).fun;

/** Types a price and returns the text of the answer. */
const price = (el: HTMLElement, value: string) => {
  const input = el.querySelector<HTMLInputElement>('.afford input')!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  TestBed.tick();
  return el.querySelector('.afford [role="status"]')!.textContent!.replace(/\s+/g, ' ');
};

describe('forecast', () => {
  afterEach(() => { if (hidden()) togglePrivacy(); });

  it('shows safe to spend, lowest point and next payday', async () => {
    const el = await show();
    expect(kpi(el, 0).textContent).toContain(fmt(400_000));
    expect(kpi(el, 0).textContent).toContain('until payday, Mon 28 Dec');
    expect(kpi(el, 1).textContent).toContain('Wed 23 Dec');
    expect(kpi(el, 1).classList).not.toContain('bad');
    expect(kpi(el, 2).textContent).toContain('Mon 28 Dec');
    expect(el.querySelector('.run-out')).toBeNull();
    expect(el.textContent).toContain('assuming all spending ends up on Main');
    expect(el.querySelector('td.pos')?.textContent).toContain('+' + fmt(300_000));
  });

  it('covers no payday and a negative lowest point', async () => {
    const el = await show(data({ nextPayday: null, lowest: { day: '2027-01-14', cents: -500 }, belowZeroDay: '2027-01-14' }));
    expect(kpi(el, 0).textContent).toContain('for the next 90 days');
    expect(kpi(el, 1).classList).toContain('bad');
    expect(kpi(el, 2).textContent).toContain('None found');
    expect(el.querySelector('.run-out')?.textContent).toBe('Money runs out on Thu 14 Jan.');
  });

  it('says money runs out before the next payday', async () => {
    const el = await show(data({ belowZeroDay: '2027-01-14' }));
    expect(el.querySelector('.err.run-out')?.textContent).toBe('Money runs out on Thu 14 Jan, before the next payday.');
  });

  it('shows the first 12 events until asked for all', async () => {
    const events = Array.from({ length: 15 }, () => data().events[0]!);
    const el = await show(data({ events }));
    expect(el.querySelectorAll('tbody tr').length).toBe(12);
    el.querySelector<HTMLButtonElement>('.more')!.click();
    TestBed.tick();
    expect(el.querySelectorAll('tbody tr').length).toBe(15);
    expect(el.querySelector('.more')).toBeNull();
  });

  it('asks for a payroll account and still answers about fun money', async () => {
    const el = await show(null, null);
    expect(el.textContent).toContain('Pick your payroll account');
    expect(el.querySelector('.empty a')?.getAttribute('href')).toBe('/goals');
    expect(el.querySelector('.kpi')).toBeNull();
    const text = price(el, '1');
    expect(text).toContain('Yes, this fits your fun money.');
    expect(text).not.toContain('payday');
  });

  it('names the account without a balance', async () => {
    const el = await show(null);
    expect(el.textContent).toContain('No balance yet for Main');
  });

  it('gives the three verdicts', async () => {
    const el = await show();
    expect(price(el, '')).toBe('');
    let text = price(el, '1');
    expect(text).toContain('Yes, this fits your fun money.');
    expect(text).toContain('Fun money left after: ' + fmt(fun - 100));
    expect(text).toContain('Before payday you would still have ' + fmt(399_900));
    expect(text).toContain('Invested for 10 years instead');
    expect(el.querySelector('app-pip-live')?.className).toContain('mood-happy');

    text = price(el, String(fun / 100 + 5));
    expect(text).toContain(`Possible, but it goes over fun money by ${fmt(500)}.`);
    expect(el.querySelector('app-pip-live')?.className).toContain('mood-worried');

    text = price(el, '4100');
    expect(text).toContain('Not before payday.');
    expect(text).toContain(`This would leave you ${fmt(10_000)} short before payday`);
    expect(el.querySelector('app-pip-live')?.className).toContain('mood-sad');
  });

  it('draws the zero line only when something is negative, with paydays marked', async () => {
    setOption.mockClear();
    await show();
    let { series } = await charted();
    expect(series[0].markLine).toBeUndefined();
    expect(series[1].data).toEqual([null, null, 700_000]);
    TestBed.resetTestingModule();
    setOption.mockClear();
    await show(data({ days: [{ day: '2026-12-22', cents: -1 }] }));
    ({ series } = await charted());
    expect(series[0].markLine.data).toEqual([{ yAxis: 0 }]);
  });

  it('leaks no amount while amounts are hidden', async () => {
    togglePrivacy();
    setOption.mockClear();
    const el = await show(data({ belowZeroDay: '2027-01-14' }));
    price(el, '4100');
    expect(el.textContent).toContain('••••');
    for (const cents of [400_000, 100_000, 300_000, 2100, 10_000, 410_000, fun]) expect(el.textContent).not.toContain((cents / 100).toLocaleString('en-US'));
    expect(el.querySelector('.afford [role="status"]')!.textContent!.replace(/10 years|90 days/g, '').replace(/\d+(\.\d)? months?/, '')).not.toMatch(/\d/);
    const option = await charted();
    expect(option.yAxis.axisLabel.show).toBe(false);
    expect(option.tooltip.show).toBe(false);
    expect(option.aria.enabled).toBe(false);
  });

  it('focuses the price on ?afford=1, also when already open, then clears it', async () => {
    const params = new BehaviorSubject(convertToParamMap({ afford: '1' }));
    const navigate = vi.fn(async () => true);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        { provide: Api, useValue: { forecast: async () => ({ account: null, forecast: null }), config: async () => config(), summary: async () => ({ spend: {}, income: {} }), actuals: async () => ({}) } },
        { provide: ActivatedRoute, useValue: { queryParamMap: params } },
        { provide: Router, useValue: { navigate, events: new BehaviorSubject(null), createUrlTree: () => ({}), serializeUrl: () => '' } },
      ],
    });
    const fixture = TestBed.createComponent(Forecast);
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    const input = fixture.nativeElement.querySelector('.afford input');
    expect(document.activeElement).toBe(input);
    expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { afford: null } }));

    params.next(convertToParamMap({}));
    await fixture.whenStable();
    (input as HTMLInputElement).blur();
    params.next(convertToParamMap({ afford: '1' }));
    await fixture.whenStable();
    expect(document.activeElement).toBe(input);
    fixture.nativeElement.remove();
  });
});
