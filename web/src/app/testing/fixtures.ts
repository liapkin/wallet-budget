import { Type } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import seed from '../../../../config/seed-config.example.json';
import { seedToConfig } from '../../../../shared/src/seed.ts';
import { vi } from 'vitest';
import { athensDay } from '../../../../shared/src/month.ts';
import { currentMonth, yearToShow } from '../format';

export const config = () => structuredClone(seedToConfig(seed));
export const month = currentMonth();
/** The year the Year page opens on: in early January still the one that just ended. */
export const shownYear = yearToShow(athensDay());
/** Runs a test on the 15th of `month`, so it does not depend on how old the month is today. */
export const midMonth = async (run: () => Promise<void>) => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(`${month}-15T12:00:00Z`) });
  try { await run(); } finally { vi.useRealTimers(); }
};
const emptyHoldings = {
  summary: { coins: [], totals: { valueCents: 0, paidCents: 0, profitCents: 0, profitPct: null, pct24h: null }, best: null, worst: null, tags: [] },
  updatedAt: null,
};
const group = config().wallet.groups[0];

export const row = (id: number, over: Record<string, unknown> = {}) => ({
  id, source: 'api', account: 'Main', category: 'Food', amountCents: -1250, type: 'Expenses', paymentType: 'Card',
  note: `Note ${id}`, dateUtc: `${month}-05T10:00:00Z`, groupOverride: null, isDup: false, dupOf: null, grp: group, month, ...over,
});

export const meta = { groups: [group], excludedGroups: [], accounts: ['Main'], months: [month], demo: false, lastSync: null, currency: 'EUR', currencyLocked: true };
export const summary = { spend: { [month]: { [group]: { cents: 12500, count: 3 } } }, income: { [month]: 200000 } };
export const accounts = [{ id: 'a1', name: 'Main', balanceCents: 100000, currency: 'EUR', updatedAt: `${month}-01T00:00:00Z` },
  { id: 'a2', name: 'Savings', balanceCents: 50000, currency: 'EUR', updatedAt: `${month}-01T00:00:00Z` },
  { id: 'a3', name: 'Abroad', balanceCents: 7000, currency: 'GBP', updatedAt: `${month}-01T00:00:00Z` }];

/** Default responses keyed by URL path (query string ignored). Override per test. */
export const responses = (): Record<string, unknown> => ({
  '/api/config': config(),
  '/api/meta': meta,
  '/api/summary': summary,
  '/api/actuals': {},
  '/api/accounts': accounts,
  '/api/recurring': {
    items: [{ merchant: 'gym', note: 'Gym membership', group, cents: 3000, lastDay: `${month}-01`, nextDay: `${month}-28`, count: 6, rise: null }],
    totalCents: 3000,
  },
  '/api/owed': [],
  '/api/challenge': null,
  '/api/forecast': { account: null, forecast: null },
  '/api/notices': [],
  '/api/cash': { hasAccount: false, walletCents: null, count: null, pocketCents: null, records: [] },
  '/api/payday': { account: null, plan: null },
  '/api/push/key': { key: null },
  '/api/wallet-categories': [],
  '/api/records': [row(1), row(2)],
  '/api/possible-duplicates': [],
  '/api/cash-topups': { cashAccountId: null, items: [] },
  '/api/cash-splits': { cashAccountId: null, emergency: null, items: [] },
  '/api/unclassified': [],
  [`/api/month-close/${month}`]: { transfers: [], done: [] },
  '/api/balances/history': [],
  '/api/holdings/crypto': emptyHoldings,
  '/api/holdings/etf': emptyHoldings,
  [`/api/year/${shownYear}`]: { year: shownYear, totalCents: 0, prevTotalCents: 0, groups: [], best: null, worst: null },
});

// Not fixture.whenStable(): it waits on the HTTP requests we have not flushed yet.
const tick = () => new Promise((r) => setTimeout(r, 0));
// jsdom lacks ResizeObserver, which ChartView uses.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

/** Creates the component, answers every GET with a fixture (unknown URL throws), and settles. */
export async function mount<T>(type: Type<T>, over: Record<string, unknown> = {}, routeData?: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), ...(routeData ? [{ provide: ActivatedRoute, useValue: { snapshot: { data: routeData } } }] : []), provideHttpClient(), provideHttpClientTesting()] });
  const data = { ...responses(), ...over };
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(type);
  for (let i = 0; i < 5; i++) {
    fixture.detectChanges();
    await tick();
    for (const req of http.match(() => true)) {
      const path = req.request.url;
      if (!(path in data)) throw new Error(`Unmocked ${req.request.method} ${req.request.urlWithParams}`);
      req.flush(data[path] as object);
    }
  }
  fixture.detectChanges();
  await tick();
  fixture.detectChanges();
  http.verify();
  return fixture.nativeElement as HTMLElement;
}

/** The place handed to the page's scene, or null when the page shows none. */
export const placeOf = (el: HTMLElement) => {
  const scene = el.querySelector('app-place');
  return scene ? (globalThis as any).ng.getComponent(scene).place() : null;
};
