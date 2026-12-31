import { Component } from '@angular/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { athensDay } from '../../../shared/src/month.ts';
import { firstMonday } from '../../../shared/src/challenge.ts';
import { Challenge } from './challenge';
import { config, mount } from './testing/fixtures';

const cfg = config();
const group = cfg.allocation.funGroups[0]!;
const monday = new Date(Date.parse(firstMonday(athensDay())) - (firstMonday(athensDay()) === athensDay() ? 0 : 7 * 86_400_000)).toISOString().slice(0, 10);
const running = {
  group, since: '2026-01-05', wins: 1, streak: 0, savedCents: 1500,
  weeks: [{ from: '2026-01-05', count: 2, cents: 2000, target: 3, won: true }, { from: '2026-01-12', count: 5, cents: 5000, target: 3, won: false }, { from: monday, count: 1, cents: 900, target: 3, won: null }],
};
let shownGroup: string | undefined;
@Component({ imports: [Challenge], template: '<app-challenge [group]="group" />' })
class Host {
  group = shownGroup;
}
const show = (challenge: unknown, g?: string) => ((shownGroup = g), mount(Host, { '/api/challenge': challenge, '/api/config': challenge ? { ...cfg, challenge: { group, since: '2026-01-05' } } : cfg }));
async function sent(saved: unknown = cfg): Promise<any> {
  const http = TestBed.inject(HttpTestingController);
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0));
    for (const req of http.match(() => true)) {
      if (req.request.method === 'PUT') return req.request.body;
      req.flush(saved as object);
    }
  }
}

describe('challenge', () => {
  it('shows this week, the past weeks and the streak', async () => {
    const text = (await show(running, group)).textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('1 of at most 3 this week');
    expect(text).toContain('✓ 2/3');
    expect(text).toContain('✗ 5/3');
    expect(text).toContain('1 won, 0 in a row');
  });

  it('leaves the week list to the Analysis page', async () => {
    const el = await show(running);
    expect(el.querySelector('.weeks')).toBeNull();
    expect(el.textContent).toContain('1 won, 0 in a row');
  });

  it('is absent without a challenge, and on another group', async () => {
    expect((await show(null)).textContent!.trim()).toBe('');
    TestBed.resetTestingModule();
    expect((await show(running, 'Rent')).textContent!.trim()).toBe('');
    TestBed.resetTestingModule();
    expect((await show(null, 'Rent')).textContent!.trim()).toBe('');
  });

  it('starts on a Monday and stops, changing only the challenge', async () => {
    (await show(null, group)).querySelector('button')!.click();
    expect(await sent()).toEqual({ ...cfg, challenge: { group, since: firstMonday(athensDay()) } });
    TestBed.resetTestingModule();
    (await show(running, group)).querySelector('button')!.click();
    expect(await sent({ ...cfg, challenge: { group, since: '2026-01-05' } })).toEqual(cfg);
  });
});
