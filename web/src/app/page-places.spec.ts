import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { BudgetEdit } from './budget-edit';
import { Cash } from './cash';
import { Forecast } from './forecast';
import { GoalsComponent } from './goals';
import { GroceriesComponent } from './groceries';
import { HabitsComponent } from './habits';
import { NetWorth } from './networth';
import { Records } from './records';
import { Recurring } from './recurring';
import { config, mount, placeOf } from './testing/fixtures';

vi.mock('echarts/core', () => ({ use() {}, registerTheme() {}, init: () => ({ setOption() {}, resize() {}, dispose() {} }) }));

describe('Pip on every page', () => {
  it('Net worth builds the lighthouse from the total', async () => {
    const place = placeOf(await mount(NetWorth));
    expect(place.kind).toBe('networth');
    expect(place.height).toBeCloseTo(Math.log10(157_000 / 10_000) / 4);
  });

  it('Goals gets the progress of all goals together', async () => {
    const c = config();
    c.allocation.goals.emergency = { ...c.allocation.goals.emergency, target: 100_000, accounts: ['Savings'] };
    c.allocation.goals.sinking = { ...c.allocation.goals.sinking, target: 100_000, accounts: [] };
    expect(placeOf(await mount(GoalsComponent, { '/api/config': c }))).toEqual({ kind: 'goals', progress: 0.25 });
  });

  it('Forecast gets the weather', async () => {
    const forecast = { days: [{ day: '2026-12-22', cents: -1 }], events: [], perDayCents: 0, nextPayday: null, safeCents: 0, lowest: { day: '2026-12-22', cents: -1 }, belowZeroDay: '2026-12-22' };
    expect(placeOf(await mount(Forecast, { '/api/forecast': { account: 'Main', forecast } }))).toEqual({ kind: 'forecast', weather: 'storm' });
    TestBed.resetTestingModule();
    expect(placeOf(await mount(Forecast))).toBeNull();
  });

  it('Recurring gets the days to the next payments', async () => {
    const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Athens' });
    const items = [{ merchant: 'gym', note: 'Gym', group: 'x', cents: 3000, lastDay: '2026-01-01', nextDay: tomorrow, count: 3, rise: null }];
    expect(placeOf(await mount(Recurring, { '/api/recurring': { items, totalCents: 3000 } }))).toEqual({ kind: 'recurring', days: [1] });
  });

  it('Cash gets the coin stacks, and none without a Cash account', async () => {
    const cash = { hasAccount: true, walletCents: 7000, count: null, pocketCents: null, records: [] };
    expect(placeOf(await mount(Cash, { '/api/cash': cash }))).toEqual({ kind: 'cash', stacks: 4 });
    TestBed.resetTestingModule();
    expect(placeOf(await mount(Cash))).toBeNull();
  });

  it('Records gets receipts for the running month', async () => {
    const el = await mount(Records);
    expect(placeOf(el).kind).toBe('records');
    expect(el.querySelector('.page-head + app-place')).not.toBeNull();
  });

  it('Budget gets the load of the draft', async () => {
    const place = placeOf(await mount(BudgetEdit));
    expect(place.kind).toBe('budget');
    expect(place.load).toBeGreaterThan(0);
  });

  it('Groceries gets the share ticked', async () => {
    localStorage.clear();
    expect(placeOf(await mount(GroceriesComponent))).toEqual({ kind: 'groceries', filled: 0 });
  });

  it('Habits gets seven days', async () => {
    const habits = [{ id: 'read', name: 'Read' }];
    const el = await mount(HabitsComponent, { '/api/config': { ...config(), habits }, '/api/habits': [], '/api/push/key': { key: null } });
    expect(placeOf(el)).toEqual({ kind: 'habits', days: Array(7).fill(false) });
  });
});
