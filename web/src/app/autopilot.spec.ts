import { Component } from '@angular/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { PlanData } from '../../../shared/src/autoplan.ts';
import type { Config } from '../../../shared/src/types.ts';
import { Autopilot } from './autopilot';
import { addMonths } from './format';
import { config, month, mount } from './testing/fixtures';

const cfg = config();
cfg.income.netSalaryPerMonth = 300_000;
cfg.coreExpenses = cfg.coreExpenses.slice(0, 1).map((l) => ({ ...l, plan: 100_000, source: 'manual' }));
cfg.allocation.funPerMonth = 20_000;
cfg.allocation.goals.sinking.perMonth = 10_000;
const data: PlanData = { spend: Object.fromEntries([1, 2, 3].map((n) => [addMonths(month, -n), { [cfg.allocation.funGroups[0]!]: { cents: 50_000, count: 9 } }])), typed: {} };
let used: Config = cfg;

@Component({ imports: [Autopilot], template: '<app-autopilot [cfg]="cfg" [data]="data" />' })
class Host {
  cfg = used;
  data = data;
}
const show = (c: Config) => ((used = c), mount(Host, { '/api/config': c }));
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.includes(text))!;
async function sent(c: Config): Promise<Config> {
  const http = TestBed.inject(HttpTestingController);
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0));
    for (const req of http.match(() => true)) {
      if (req.request.method === 'PUT') return req.request.body;
      req.flush(c as object);
    }
  }
  throw new Error('nothing saved');
}

describe('autopilot', () => {
  it('proposes a plan and saves it with what it replaced; undo puts that back', async () => {
    const el = await show(cfg);
    expect(el.textContent).toContain('Autopilot: your plan for this month');
    expect([...el.querySelectorAll('li .name')].map((n) => n.textContent)).toContain('Investing');
    button(el, 'Use this plan').click();
    const saved = await sent(cfg);
    expect(saved.allocation.funPerMonth).toBe(45_000);
    expect(saved.autoplan).toMatchObject({ month, before: { fun: 20_000, sinking: 10_000 } });
    TestBed.resetTestingModule();

    const after = await show(saved);
    expect(after.textContent).toContain("Autopilot set this month's plan.");
    button(after, 'Undo').click();
    const undone = await sent(saved);
    expect({ ...undone, autoplan: undefined }).toEqual({ ...cfg, autoplan: undefined });
  });

  it('a late second tap keeps the plan that Undo brings back', async () => {
    const el = await show(cfg);
    const done = { ...cfg, autoplan: { month, before: { core: {}, fun: 1, sinking: 2, takeout: 3, kiosk: 4 } } };
    button(el, 'Use this plan').click();
    expect(await sent(done)).toEqual(done);
  });

  it('stays away for the month once refused', async () => {
    const el = await show(cfg);
    button(el, 'Not this month').click();
    const saved = await sent(cfg);
    expect(saved).toEqual({ ...cfg, autoplan: { month, before: null } });
    TestBed.resetTestingModule();
    expect((await show(saved)).textContent!.trim()).toBe('');
  });
});
