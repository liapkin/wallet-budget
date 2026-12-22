import { Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { athensDay } from '../../../shared/src/month.ts';
import { Api } from './api';
import { fmt, groupColor, HOLLOW } from './format';
import { Pip } from './ui/pip';
import { Refresh } from './ui/refresh';

const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
/** 'YYYY-MM-DD' parses as UTC midnight and is formatted in UTC, so the calendar day never shifts. */
const day = (d: string) => dayFmt.format(new Date(d)).replace(',', '');

const relative = (d: string, today = athensDay()) => {
  const n = (Date.parse(d) - Date.parse(today)) / 86_400_000;
  if (n < 0) return `${-n} ${n === -1 ? 'day' : 'days'} late`;
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
};

@Component({
  selector: 'app-recurring',
  imports: [Pip, RouterLink],
  styles: `
    .dot { margin-right: var(--sp-2); }
    .title { flex: 1; text-align: left; }
    .group { display: block; font-size: var(--fs-sm); font-weight: 400; }
    .group a { color: var(--muted); text-decoration: none; display: inline-flex; align-items: center; }
    @media (hover: hover) { .group a:hover { text-decoration: underline; } }
    .rise { display: block; color: var(--bad); font-size: var(--fs-sm); }
    .when { display: block; font-size: var(--fs-sm); }
    .kpi .value.name { font-size: var(--fs-lg); }
    @media (max-width: 640px) { .group a { min-height: 44px; } }
  `,
  template: `
    <div class="page-head"><h1>Recurring</h1></div>
    @if (data.error()) {
      <p class="err">Could not load recurring payments. <button type="button" (click)="data.reload()">Retry</button></p>
    } @else if (!data.hasValue()) {
      <div class="card" role="status" aria-label="Loading"><div class="skeleton" style="height: 12rem"></div></div>
    } @else if (!data.value()!.items.length) {
      <div class="card empty"><app-pip scene="no-records" /><strong>No recurring payments yet</strong><span>A payment counts after three monthly charges.</span></div>
    } @else {
      @let d = data.value()!;
      @let next = d.items[0];
      <div class="kpis">
        <div class="kpi"><div class="label">Per month</div><div class="value">{{ fmt(d.totalCents) }}</div></div>
        <div class="kpi"><div class="label">Next due</div><div class="value name">{{ next.note }}</div><div class="sub">{{ relative(next.nextDay) }}</div></div>
        <div class="kpi"><div class="label">Price rises</div><div class="value">{{ rises() }}</div></div>
      </div>
      <div class="scroll">
        <table class="stack">
          <thead><tr><th>Payment</th><th>Next due</th><th class="num">Amount</th><th class="num">Times seen</th></tr></thead>
          <tbody>
            @for (i of d.items; track i.merchant) {
              <tr>
                <!-- one child: the global last-row rule makes this cell flex and right-aligned -->
                <td class="stack-title"><div class="title">
                  {{ i.note }}
                  <span class="group"><a [routerLink]="['/analysis', i.group]"><span class="dot" [class.hollow]="hollow.has(i.group)" [style.--dot]="color(i.group)"></span>{{ i.group }}</a></span>
                </div></td>
                <td data-label="Next due"><div>{{ day(i.nextDay) }}<span class="when muted">{{ relative(i.nextDay) }}</span></div></td>
                <td class="num" data-label="Amount">
                  <div>{{ fmt(i.cents) }}@if (i.rise; as r) { <span class="rise">▲ up from {{ fmt(r.fromCents) }}</span> }</div>
                </td>
                <td class="num" data-label="Times seen">{{ i.count }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <p class="muted">Monthly payments only, estimated from past records.</p>
    }
  `,
})
export class Recurring {
  private api = inject(Api);
  private tick = inject(Refresh).tick;
  protected fmt = fmt;
  protected color = groupColor;
  protected hollow = HOLLOW;
  protected day = day;
  protected relative = relative;
  protected data = resource({ params: () => this.tick(), loader: () => this.api.recurring() });
  protected rises = computed(() => this.data.value()?.items.filter((i) => i.rise).length ?? 0);
}
