import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, resource } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { Account } from './api';
import { savingsAccounts } from '../../../shared/src/budget.ts';
import type { Config } from '../../../shared/src/types.ts';
import { axisEuro, currencySymbol, fmt } from './format';
import { networthPlace } from './place-facts';
import { PlaceScene } from './ui/harbour/place';
import { COIN_STACK } from './ui/sprites';
import { ChartView } from './ui/chart';
import { Px } from './ui/pixels';
import { hidden } from './ui/privacy';
import { Refresh } from './ui/refresh';
import { Roll } from './ui/roll';
import { phone } from './ui/viewport';

type Snap = { day: string; account: string; balanceCents: number };

export type Column = { name: string; cents: number; coins: number; pct: number };

/**
 * Shelf columns: Savings, each investment account not already counted in Savings, Cash when it is
 * in neither, then Other accounts when positive. Coins scale to the largest column (at least 1 when positive, max 12).
 */
export function shelfColumns(balances: Record<string, number>, savingsNames: string[], invNames: string[]): Column[] {
  const sum = (names: string[]) => names.reduce((s, n) => s + (balances[n] ?? 0), 0);
  const savings = sum(savingsNames);
  const invs = invNames.filter((n) => !savingsNames.includes(n));
  const cash = 'Cash' in balances && !savingsNames.includes('Cash') && !invs.includes('Cash') ? ['Cash'] : [];
  const other = Object.values(balances).reduce((s, c) => s + c, 0) - savings - sum(invs) - sum(cash);
  const cols = [
    { name: 'Savings', cents: savings },
    ...[...invs, ...cash].map((n) => ({ name: n, cents: balances[n] ?? 0 })),
    ...(other > 0 ? [{ name: 'Other accounts', cents: other }] : []),
  ];
  const max = Math.max(...cols.map((c) => c.cents));
  const positive = cols.reduce((s, c) => s + Math.max(0, c.cents), 0);
  return cols.map((c) => ({
    ...c,
    coins: c.cents > 0 ? Math.max(1, Math.round((c.cents / max) * 12)) : 0,
    pct: c.cents > 0 ? Math.round((c.cents / positive) * 100) : 0,
  }));
}

@Component({
  selector: 'app-networth',
  imports: [ChartView, PlaceScene, Px, Roll],
  styles: `
    .kpis { grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); } .card { min-width: 0; }
    .shelf { display: grid; grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr)); gap: 16px 8px; text-align: center; }
    .col { min-width: 0; display: flex; flex-direction: column; align-items: center; }
    .stack { height: 111px; display: flex; flex-direction: column-reverse; align-items: center; }
    .coin { animation: drop 0.4s steps(4) both; }
    .coin + .coin { margin-bottom: -3px; }
    .coin.odd { position: relative; left: 3px; }
    .ground { width: 100%; height: 3px; background: var(--border); }
    .name { margin-top: 6px; overflow-wrap: anywhere; }
    .amt { font-variant-numeric: tabular-nums; }
    @media (max-width: 640px) { .shelf { grid-template-columns: repeat(auto-fit, minmax(5.5rem, 1fr)); } }
    @keyframes drop { from { transform: translateY(-24px); opacity: 0; } to { transform: none; opacity: 1; } }
  `,
  template: `
    <div class="page-head"><h1>Net worth</h1></div>
    @if (data.error()) {
      <p class="err">Failed to load balances.</p>
    } @else if (!data.value()) {
      <div class="card"><div class="skeleton" style="height: 240px"></div></div>
    } @else {
      @if (scene(); as s) { <app-place [place]="s.place" [mood]="s.mood" [message]="s.message" [sub]="s.sub" /> }
      <div class="kpis">
        <div class="kpi"><div class="label">Savings</div><div class="value"><app-roll [cents]="today().savings" /></div>@if (ago(); as a) { <div class="sub">{{ delta(today().savings - a.savings) }} vs 30 days ago</div> }</div>
        @for (n of invNames(); track n) {
          <div class="kpi"><div class="label">{{ n }}</div><div class="value"><app-roll [cents]="today().inv[n]" /></div></div>
        }
        <div class="kpi big"><div class="label">Total</div><div class="value"><app-roll [cents]="today().total" /></div>@if (ago(); as a) { <div class="sub">{{ delta(today().total - a.total) }} vs 30 days ago</div> }</div>
      </div>
      <section class="card"><div class="card-head"><h2>Where it sits</h2></div>
        <div class="shelf">
          @for (c of shelf(); track c.name) {
            <div class="col">
              <div class="stack" aria-hidden="true">
                @for (i of c.stack; track i) {
                  <app-px class="coin" [class.odd]="i % 2 === 1" [style.animation-delay]="i * 80 + 'ms'" [sprite]="coin" [scale]="3" />
                }
              </div>
              <div class="ground" aria-hidden="true"></div>
              <div class="name">{{ c.name }}</div>
              <div class="amt">{{ fmt(c.cents) }}</div>
              @if (!hidden()) { <div class="muted">{{ c.pct }}%</div> }
            </div>
          }
        </div>
      </section>
      @if (days().length > 1) {
        <section class="card"><div class="card-head"><h2>Balance over time</h2></div><app-chart [option]="chart()" [height]="chartH()" /></section>
      }
      <p class="muted">
        @if (days().length) { History starts on {{ days()[0] }}; a point is added on every fetch. } @else { No history yet; a point is added on every fetch. }
      </p>
    }
  `,
})
export class NetWorth {
  protected fmt = fmt;
  protected hidden = hidden;
  protected coin = COIN_STACK;
  protected chartH = computed(() => (phone() ? 260 : 320));
  private http = inject(HttpClient);
  private tick = inject(Refresh).tick;
  protected data = resource({
    params: () => this.tick(),
    loader: async () => {
      const [accounts, history, cfg] = await Promise.all([
        firstValueFrom(this.http.get<Account[]>('/api/accounts')),
        firstValueFrom(this.http.get<Snap[]>('/api/balances/history')),
        firstValueFrom(this.http.get<Config>('/api/config')),
      ]);
      return { accounts, history, cfg };
    },
  });

  private split(rows: { name: string; cents: number }[]) {
    const cfg = this.data.value()!.cfg;
    const sum = (names: string[]) => rows.filter((r) => names.includes(r.name)).reduce((s, r) => s + r.cents, 0);
    return { savings: sum(savingsAccounts(cfg)), inv: Object.fromEntries(cfg.allocation.investmentAccounts.map((n) => [n, sum([n])])), total: rows.reduce((s, r) => s + r.cents, 0) };
  }

  protected today = computed(() =>
    this.split(this.data.value()!.accounts.map((a) => ({ name: a.name, cents: a.balanceCents ?? 0 }))),
  );
  protected invNames = computed(() => this.data.value()!.cfg.allocation.investmentAccounts);
  protected shelf = computed(() => {
    const { accounts, cfg } = this.data.value()!;
    const balances = Object.fromEntries(accounts.map((a) => [a.name, a.balanceCents ?? 0]));
    return shelfColumns(balances, savingsAccounts(cfg), cfg.allocation.investmentAccounts).map((c) => ({
      ...c,
      stack: [...Array(hidden() ? (c.cents > 0 ? 4 : 0) : c.coins).keys()],
    }));
  });
  protected days = computed(() => [...new Set(this.data.value()?.history.map((h) => h.day))].sort());

  /** Balances at the latest snapshot at least 30 days old; null while history is shorter. */
  protected ago = computed(() => {
    const cut = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const day = this.days().filter((d) => d <= cut).at(-1);
    return day ? this.split(this.data.value()!.history.filter((x) => x.day === day).map((x) => ({ name: x.account, cents: x.balanceCents }))) : null;
  });
  protected delta = (c: number) => (c < 0 ? '−' : '+') + fmt(Math.abs(c));

  protected scene = computed(() => {
    if (!this.data.hasValue() || !this.data.value()!.accounts.length) return null;
    const perDay = new Map<string, number>();
    for (const h of this.data.value()!.history) perDay.set(h.day, (perDay.get(h.day) ?? 0) + h.balanceCents);
    return networthPlace(this.today().total, this.ago()?.total ?? null, [...perDay].map(([day, cents]) => ({ day, cents })), hidden());
  });

  protected chart = computed(() => {
    const h = this.data.value()!.history;
    const days = this.days();
    const per = days.map((d) => this.split(h.filter((x) => x.day === d).map((x) => ({ name: x.account, cents: x.balanceCents }))));
    const symbol = currencySymbol();
    const line = (name: string, get: (p: (typeof per)[number]) => number) => ({ name, type: 'line', data: per.map(get) });
    return {
      grid: { left: 8, right: 16, top: 44, bottom: 8, containLabel: true },
      tooltip: {
        trigger: 'axis',
        formatter: (ps: { axisValue: string; seriesName: string; value: number; marker: string }[]) =>
          `<strong>${ps[0]?.axisValue ?? ''}</strong>` +
          ps.map((p) => `<div style="display:flex;justify-content:space-between;gap:16px">${p.marker}<span style="flex:1">${p.seriesName}</span><span>${fmt(p.value)}</span></div>`).join(''),
      },
      xAxis: { type: 'category', data: days },
      yAxis: {
        type: 'value',
        axisLabel: { formatter: axisEuro(symbol) },
        splitLine: { lineStyle: { type: 'dashed', opacity: 0.35 } },
      },
      series: [line('Savings', (p) => p.savings), ...this.invNames().map((n) => line(n, (p) => p.inv[n])), line('Total', (p) => p.total)],
    };
  });
}
