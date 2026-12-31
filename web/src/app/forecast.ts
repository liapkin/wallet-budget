import { Component, computed, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { afford } from '../../../shared/src/afford.ts';
import { allocation, monthStatus } from '../../../shared/src/budget.ts';
import { Api } from './api';
import { currencySymbol, currentMonth, fmt, isoDay, parseMoney, relativeDay, val, axisEuro } from './format';
import { ChartView } from './ui/chart';
import { MoneyInput } from './ui/money-input';
import { forecastPlace } from './place-facts';
import { PlaceScene } from './ui/harbour/place';
import { PaydayPlan } from './payday-plan';
import { Pip, PipLive } from './ui/pip';
import { live } from './ui/refresh';
import { Roll } from './ui/roll';
import { isDark } from './ui/theme';
import { phone } from './ui/viewport';
import { WhatIfCard } from './what-if';

const FIRST = 12;

@Component({
  selector: 'app-forecast',
  imports: [ChartView, MoneyInput, PaydayPlan, Pip, PipLive, PlaceScene, Roll, RouterLink, WhatIfCard],
  styles: `
    .top { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 0 var(--sp-4); align-items: start; }
    .top > * { min-width: 0; }
    .afford .affix { display: flex; }
    .afford .affix input { flex: 1; width: 100%; min-height: 44px; }
    .verdict { display: flex; align-items: center; gap: var(--sp-3); margin: var(--sp-3) 0 var(--sp-2); font-weight: 700; }
    .verdict app-pip-live { flex: none; }
    .afford p { margin: var(--sp-1) 0; overflow-wrap: anywhere; }
    .run-out { font-weight: 700; }
    .day { white-space: nowrap; }
    .more { min-height: 44px; }
    @media (max-width: 900px) {
      .top { grid-template-columns: minmax(0, 1fr); }
      .afford { order: -1; }
    }
  `,
  template: `
    <div class="page-head"><h1>Forecast</h1></div>
    @if (scene(); as s) { <app-place [place]="s.place" [mood]="s.mood" [message]="s.message" [sub]="s.sub" /> } @else if (waiting()) { <div class="scene-wait skeleton"></div> }
    @if (view(); as f) {
      <div class="kpis">
        <div class="kpi">
          <div class="label">Safe to spend</div>
          <div class="value"><app-roll [cents]="f.safeCents" /></div>
          <div class="sub">{{ f.nextPayday ? 'until payday, ' + day(f.nextPayday) : 'for the next 90 days' }}</div>
        </div>
        <div class="kpi" [class.bad]="f.lowest.cents < 0">
          <div class="label">Lowest point</div>
          <div class="value"><app-roll [cents]="f.lowest.cents" /></div>
          <div class="sub">{{ day(f.lowest.day) }}</div>
        </div>
        <div class="kpi">
          <div class="label">Next payday</div>
          <div class="value">{{ f.nextPayday ? day(f.nextPayday) : 'None found' }}</div>
          @if (f.nextPayday) { <div class="sub">{{ relative(f.nextPayday) }}</div> }
        </div>
      </div>
      @if (f.belowZeroDay) {
        <p class="err run-out">Money runs out on {{ day(f.belowZeroDay) }}{{ f.nextPayday ? ', before the next payday.' : '.' }}</p>
      }
    } @else if (waiting()) {
      <div class="kpis" aria-hidden="true">
        @for (label of ['Safe to spend', 'Lowest point', 'Next payday']; track label) { <div class="kpi"><div class="label">{{ label }}</div><div class="value">&nbsp;</div><div class="sub">&nbsp;</div></div> }
      </div>
    }
    <app-payday-plan [auto]="false" />

    <div class="top">
      <div>
        @if (data.error()) {
          <p class="err">Could not load the forecast. <button type="button" (click)="data.reload()">Retry</button></p>
        } @else if (!data.hasValue()) {
          <div class="card" role="status" aria-label="Loading"><div class="skeleton" style="height: 280px"></div></div>
        } @else if (!data.value()!.account) {
          <div class="card empty"><app-pip scene="no-history" /><strong>Pick your payroll account</strong><span>The forecast starts from its balance. <a class="link" routerLink="/goals">Choose it in Goals</a></span></div>
        } @else if (!view()) {
          <div class="card empty"><app-pip scene="no-history" /><strong>No balance yet for {{ data.value()!.account }}</strong></div>
        } @else {
          <section class="card">
            <div class="card-head"><h2>Projected balance</h2><span class="muted">Diamonds mark paydays</span></div>
            <app-chart [option]="chart()" [height]="chartHeight()" />
          </section>
        }
      </div>

      <section class="card afford">
        <div class="card-head"><h2>Can I afford it?</h2></div>
        <label class="field">Price
          <span class="affix" [attr.data-pre]="currencySymbol()"><input #price appMoney type="text" [value]="typed()" (input)="typed.set(val($event))" /></span>
        </label>
        @if (moneyError()) { <p class="err">Could not load this month's budget.</p> }
        <div role="status">
          @if (answer(); as a) {
            <div class="verdict"><app-pip-live [mood]="a.mood" [scale]="2" /><span>{{ a.verdict }}</span></div>
            <p [class.err]="a.funLeftAfterCents < 0">Fun money left after: {{ fmt(a.funLeftAfterCents) }}</p>
            @if (a.lowestBeforePaydayCents !== null) {
              <p [class.err]="a.shortBeforePayday">
                @if (a.shortBeforePayday) { This would leave you {{ fmt(-a.lowestBeforePaydayCents) }} short {{ a.payday ? 'before payday' : 'in the next 90 days' }} }
                @else { {{ a.payday ? 'Before payday' : 'For the next 90 days' }} you would still have {{ fmt(a.lowestBeforePaydayCents) }} }
              </p>
            }
            @if (a.sinkingMonths !== null) { <p>Same as {{ a.sinkingMonths }} {{ a.sinkingMonths === 1 ? 'month' : 'months' }} of sinking-fund saving</p> }
            <p class="muted">Invested for 10 years instead: about {{ fmt(a.investedCents) }} in today's money</p>
          } @else if (!typed()) {
            <div class="verdict"><app-pip-live mood="calm" [scale]="2" /><span>Type a price and Pip will tell you.</span></div>
          }
        </div>
      </section>
    </div>

    @if (view(); as f) {
      <app-what-if [forecast]="f" />
      <section class="card">
        <div class="card-head"><h2>Coming up</h2></div>
        @if (f.events.length) {
          <table class="stack compact">
            <thead><tr><th>Day</th><th>What</th><th class="num">Amount</th></tr></thead>
            <tbody>
              @for (e of shown(); track $index) {
                <tr>
                  <td class="day stack-sub">{{ day(e.day) }}</td>
                  <td class="stack-title">{{ e.label }}</td>
                  <td class="num stack-main" [class.pos]="e.kind === 'income'">{{ signed(e.cents) }}</td>
                </tr>
              }
            </tbody>
          </table>
          @if (shown().length < f.events.length) { <button type="button" class="more" (click)="all.set(true)">Show all</button> }
        } @else {
          <p class="muted">Nothing scheduled.</p>
        }
      </section>
      <p class="muted">An estimate from your last 3 months: {{ fmt(f.perDayCents) }} a day of usual spending plus the bills above. Before transfers to savings and investing, and assuming all spending ends up on {{ data.value()!.account }}.</p>
    }
  `,
})
export class Forecast {
  private api = inject(Api);
  private router = inject(Router);
  protected fmt = fmt;
  protected val = val;
  protected day = isoDay;
  protected relative = relativeDay;
  protected currencySymbol = currencySymbol;
  protected signed = (cents: number) => (cents < 0 ? '−' : '+') + fmt(Math.abs(cents));
  protected chartHeight = computed(() => (phone() ? 240 : 320));

  protected data = live({ loader: () => this.api.forecast() });
  private cfg = live({ loader: () => this.api.shownConfig() });
  private summary = live({ loader: () => this.api.summary() });
  private actuals = live({ loader: () => this.api.actuals() });
  protected moneyError = computed(() => !!(this.cfg.error() || this.summary.error() || this.actuals.error()));

  private whatIf = viewChild(WhatIfCard);
  protected view = computed(() => (this.data.hasValue() ? this.data.value()!.forecast : null));
  protected all = signal(false);
  protected shown = computed(() => {
    const events = this.view()?.events ?? [];
    return this.all() ? events : events.slice(0, FIRST);
  });

  /** The first load, not a refresh: until then its space is kept. */
  protected waiting = computed(() => this.data.status() === 'loading' || (!!this.view() && this.cfg.status() === 'loading'));
  protected scene = computed(() => {
    const f = this.view();
    if (!f || !this.cfg.hasValue()) return null;
    const salaryCents = this.cfg.value()!.income.netSalaryPerMonth;
    return forecastPlace({ lowestCents: f.lowest.cents, belowZeroDay: f.belowZeroDay, salaryCents, nextPayday: f.nextPayday, events: f.events });
  });

  protected typed = signal('');
  protected answer = computed(() => {
    const cents = parseMoney(this.typed());
    // wait for the forecast, so a verdict never flips from yes to no once it arrives
    if (!cents || cents < 0 || this.data.isLoading() || !this.cfg.hasValue() || !this.summary.hasValue() || !this.actuals.hasValue()) return null;
    const cfg = this.cfg.value()!;
    const month = currentMonth();
    const spent = Object.fromEntries(Object.entries(this.summary.value()!.spend[month] ?? {}).map(([g, c]) => [g, c.cents]));
    const forecast = this.view();
    const r = afford({
      cents,
      funLeftCents: allocation(cfg).fun - monthStatus(cfg, spent, this.actuals.value()![month] ?? {}, this.summary.value()!.linked?.[month], 0, this.summary.value()!.big?.[month]).fun,
      forecast,
      sinkingPerMonthCents: cfg.allocation.goals.sinking.perMonth,
      investing: cfg.investing,
    });
    const payday = !!forecast?.nextPayday;
    const verdict = r.shortBeforePayday
      ? { mood: 'sad' as const, verdict: payday ? 'Not before payday.' : 'Not in the next 90 days.' }
      : r.funLeftAfterCents < 0
        ? { mood: 'worried' as const, verdict: `Possible, but it goes over fun money by ${fmt(-r.funLeftAfterCents)}.` }
        : { mood: 'happy' as const, verdict: 'Yes, this fits your fun money.' };
    return { ...r, ...verdict, payday };
  });

  protected chart = computed(() => {
    const f = this.view()!;
    isDark(); // recompute the CSS colours when the theme flips
    const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const paydays = new Set(f.events.filter((e) => e.kind === 'income').map((e) => e.day));
    const line = { type: 'line', color: css('--accent') };
    const preview = this.whatIf()?.preview() ?? null;
    return {
      grid: { left: 8, right: 16, top: preview ? 32 : 16, bottom: 8, containLabel: true },
      legend: { show: !!preview, data: ['Balance', 'What if'] },
      tooltip: {
        trigger: 'axis',
        formatter: (ps: { axisValue: string; value: number; seriesName?: string }[]) => {
          const then = ps.find((p) => p.seriesName === 'What if');
          return `<strong>${ps[0]?.axisValue ?? ''}</strong><div>${fmt(ps[0]?.value ?? 0)}</div>${then ? `<div>What if: ${fmt(then.value)}</div>` : ''}`;
        },
      },
      // labels are preformatted: the chart drops formatter functions while amounts are hidden
      xAxis: { type: 'category', data: f.days.map((d) => isoDay(d.day)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisEuro(currencySymbol()) }, splitLine: { lineStyle: { type: 'dashed', opacity: 0.35 } } },
      series: [
        {
          ...line,
          name: 'Balance',
          step: 'end',
          areaStyle: { opacity: 0.15 },
          data: f.days.map((d) => d.cents),
          ...([f, preview].some((x) => x?.days.some((d) => d.cents < 0)) && {
            markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: css('--bad'), type: 'solid' }, data: [{ yAxis: 0 }] },
          }),
        },
        {
          ...line,
          lineStyle: { opacity: 0 },
          symbol: 'diamond',
          symbolSize: 10,
          showSymbol: true,
          showAllSymbol: true,
          data: f.days.map((d) => (paydays.has(d.day) ? d.cents : null)),
        },
        ...(preview ? [{ type: 'line', name: 'What if', step: 'end', color: css('--c2'), lineStyle: { type: 'dashed' }, data: preview.days.map((d) => d.cents) }] : []),
      ],
    };
  });

  private price = viewChild<ElementRef<HTMLInputElement>>('price');

  constructor() {
    // a signal, not the snapshot: the link can be followed while the screen is already open
    const asked = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((p) => p.get('afford'))));
    effect(() => {
      const input = this.price()?.nativeElement;
      if (asked() !== '1' || !input) return;
      input.focus();
      this.router.navigate([], { queryParams: { afford: null }, queryParamsHandling: 'merge', replaceUrl: true });
    });
  }
}
