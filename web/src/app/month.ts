import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, Router } from '@angular/router';
import { map } from 'rxjs';
import { allocation, capsFor, funGroups, goalEta, monthStatus, monthVerdict, plannedGroups, savings, soFar } from '../../../shared/src/budget.ts';
import { currencySymbol, fmt } from './format.ts';
import { breakdown, isSpend, projectMonthEnd, trendToDay } from '../../../shared/src/analysis.ts';
import { athensDay, athensMonth } from '../../../shared/src/month.ts';
import { daysBetween } from '../../../shared/src/recurring.ts';
import { mood } from '../../../shared/src/mood.ts';
import { harbourMonths } from '../../../shared/src/harbour.ts';
import { Api } from './api';
import { addMonths, dayLabel, groupColor, HOLLOW } from './format';
import { MonthStory } from './month-story';
import { Autopilot } from './autopilot';
import { Challenge } from './challenge';
import { PaydayPlan } from './payday-plan';
import { burst } from './ui/burst';
import { SpendCalendar } from './ui/calendar';
import { ChartView } from './ui/chart';
import { Icon } from './ui/icons';
import { isDark } from './ui/theme';
import { MonthPicker } from './ui/month-picker';
import { Notices } from './ui/notices';
import { Pip } from './ui/pip';
import { live, Refresh } from './ui/refresh';
import { Roll } from './ui/roll';
import { Toast } from './ui/toast';
import { phone } from './ui/viewport';
import { Harbour } from './ui/harbour/harbour';

const athensHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', hour: '2-digit', hourCycle: 'h23' });
const dueDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const pct = (a: number, b: number) => (b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0);

const TABS = [{ id: 'spending', label: 'Spending' }, { id: 'plan', label: 'Plan' }, { id: 'money', label: 'Money' }] as const;
/** The chosen phone tab, kept while the app is open. */
export const monthTab = signal<(typeof TABS)[number]['id']>('spending');
/** Whether the phone's Spending tab shows everything, kept like the tab. */
export const spendingMore = signal(false);

@Component({
  selector: 'app-month',
  imports: [Autopilot, Challenge, Icon, MonthPicker, PaydayPlan, ChartView, RouterLink, NgTemplateOutlet, Pip, Roll, SpendCalendar, Harbour, MonthStory, Notices],
  styles: `
    /* phones use the shared .kpis grid: two per row */
    @media (min-width: 641px) { .hero { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--sp-3); margin-bottom: var(--sp-4); } }
    .hero .kpi .over { color: var(--bad); }
    .progress > i { background: var(--dot, var(--accent)); }
    .progress > i.over { background: var(--bad); }
    .rows { display: grid; gap: var(--sp-3); }
    .row { display: grid; grid-template-columns: 1fr auto; gap: var(--sp-1) var(--sp-3); align-items: center; }
    .row .name { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; }
    .row .progress { grid-column: 1 / -1; }
    a.row { color: inherit; text-decoration: none; cursor: pointer; border-radius: var(--r-md, 6px); }
    @media (hover: hover) { a.row:hover { background: var(--surface-2); } }
    .trend { font-size: var(--fs-xs); margin-left: var(--sp-1); }
    .trend.worse { color: var(--bad); }
    .trend.better { color: var(--good); }
    .latest { list-style: none; margin: 0; padding: 0; }
    .latest li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; border-bottom: 1px solid var(--border); }
    .latest li:last-child { border-bottom: 0; }
    .latest .note { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
    .latest small { display: block; margin-top: var(--sp-1); }
    .latest .chip { font-size: var(--fs-sm); }
    .latest .amt { display: flex; flex-direction: column; align-items: flex-end; }
    .facts { display: contents; }
    .balances { display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-5, 2rem); }
    .balances > * { display: flex; align-items: center; gap: var(--sp-2); }
    .balances a { color: inherit; min-height: 44px; margin-block: calc(-1 * var(--sp-2)); }
    .balances a .muted { text-decoration: underline; }
    .wide { width: 100%; min-height: 44px; margin-bottom: var(--sp-3); }
    .safe { display: block; margin-bottom: var(--sp-2); font-weight: 700; }
    a.kpi { color: inherit; text-decoration: none; }
    .tabs { display: flex; width: 100%; margin-bottom: var(--sp-3); }
    .tabs button { flex: 1; min-height: 44px; }
    .sk-kpi { height: 6.5rem; border-radius: var(--r-lg); }
    .sk-card { height: 16rem; border-radius: var(--r-lg); margin-bottom: var(--sp-4); }
    .sk-world { height: 550px; margin-bottom: var(--sp-4); }
    @media (max-width: 640px) { .sk-world { height: 340px; } }
    @media (min-width: 1200px) { .pair { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--sp-4); align-items: start; } }
    .src { display: inline-flex; align-items: center; margin-left: 6px; vertical-align: middle; color: var(--accent); }
    .src.muted { color: var(--muted); }
    .goal { grid-template-columns: 1fr auto minmax(9rem, auto); }
    .goal .num.met { color: var(--good); }
    .goal .progress > i.met { background: var(--good); }
    .goal.done .xf { color: var(--muted); text-decoration: line-through; }
    @media (max-width: 640px) {
      .hero .kpi .value { font-size: 1.5rem; overflow-wrap: anywhere; }
      .goal { grid-template-columns: minmax(0, 1fr) auto; }
      .goal .name { overflow-wrap: anywhere; }
      .goal .num { white-space: nowrap; text-align: right; }
      .goal .progress { order: 2; }
      .goal > :is(.xf, span:empty) { order: 3; grid-column: 1 / -1; }
      .goal > span:empty { display: none; }
      .card-head h2 { flex: 1 1 100%; }
      .card-head:has(> a) h2 { flex: 1 1 auto; }
      .card { padding: var(--sp-3); }
      .facts { display: flex; flex-wrap: wrap; column-gap: var(--sp-4); }
      .balances { flex: 1 1 100%; flex-direction: column; gap: 0; }
      .balances > * { justify-content: space-between; min-height: 2rem; }
      .balances a { min-height: 44px; margin: 0; }
      .hero .kpi:not(.big) .value { font-size: min(var(--fs-lg), 6vw); }
      .add { width: 44px; padding: 0; display: inline-grid; place-items: center; }
      .add span { display: none; }
      .page-head .actions { gap: var(--sp-2); }
      .cols { gap: 0; }
      .card-head a, .safe { display: flex; align-items: center; min-height: 44px; }
      .card-head a { margin-block: calc(-1 * var(--sp-2)); }
      .rows { gap: var(--sp-2); }
      .links { gap: var(--sp-1); }
      a.row { min-height: 44px; align-content: center; }
      /* core lines: name left, amount right; the amount drops below only when both cannot fit */
      .core .row { display: flex; flex-wrap: wrap; justify-content: space-between; }
      .core .name { display: block; flex: 1 1 6.5rem; overflow-wrap: anywhere; }
      .core .src { display: none; }
      .core .name small { margin-left: var(--sp-2); font-size: var(--fs-xs); }
      .core .num { margin-left: auto; font-size: var(--fs-sm); }
      .core .progress { flex: 0 0 100%; }
      .more { width: 100%; margin-top: var(--sp-3); }
      .card-head .more { width: auto; min-height: 44px; margin: calc(-1 * var(--sp-2)) 0; }
      .card-head:has(> .more) h2 { flex: 1 1 auto; }
      /* a tighter phone page: numbers first, less scrolling */
      app-harbour, .tabs, .card, .hero.kpis.kpis.kpis { margin-bottom: var(--sp-2); }
      .hero .kpi.big .value { font-size: 2rem; }
      .due .latest li { padding: var(--sp-1) 0; }
      .page-head { margin-bottom: var(--sp-2); }
      .recap { min-height: 44px; padding: 0 var(--sp-1); font-size: var(--fs-xs); }
      .page-head ::ng-deep app-month-picker .lbl { min-width: 8rem; }
      /* latest records: name and amount, then date and group */
      .records li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--sp-2); }
      .records li > div { display: contents; }
      .records .note { flex: 1 1 calc(100% - 7.5rem); min-width: 0; }
      .records .num { order: 1; margin-left: auto; }
      .records small { order: 2; margin: 0; }
      .records .chip { order: 3; min-height: 0; padding: 0; border: 0; background: none; }
    }
  `,
  template: `
    <div class="page-head">
      <h1>Overview</h1>
      <div class="actions">
        <button type="button" class="primary add" aria-label="Add expense" (click)="addExpense()"><app-icon name="plus" [size]="16" />&ngsp;<span>Add expense</span></button>
        <app-month-picker [(month)]="month" />
        <!-- phones: one word beside the month picker, so the head stays one row -->
        @if (hasRecap()) { <button type="button" [class.recap]="phone()" aria-label="Play recap" (click)="playRecap($event)">@if (phone()) { Recap } @else { Play recap }</button> }
        @if (lastRecap(); as last) { <button type="button" [class]="phone() ? 'recap' : 'link'" aria-label="Play last month's recap" (click)="playRecap($event, last)">@if (phone()) { Recap } @else { Play last month's recap }</button> }
        @if (updated()) { <span [class.muted]="!stale()" [class.err]="stale()">{{ stale() ? 'Sync stale, ' + updated().toLowerCase() : updated() }}</span> }
      </div>
    </div>
    @if (error()) {
      <p class="err">Could not load data. <button type="button" (click)="cfg.reload(); summary.reload()">Retry</button></p>
    }
    <ng-template #xfer let-key="key">
      @if (showClose() && transfer(key); as t) {
        <label class="switch xf"><input type="checkbox" [checked]="doneKeys().includes(key)" (change)="toggleDone(key, $any($event.target))" [attr.aria-label]="'Done: ' + t.label" /> move {{ fmt(t.cents) }}@if (t.gap !== undefined) { <span class="muted"> of gap {{ fmt(t.gap) }}{{ t.optional ? ', optional' : '' }}</span> }</label>
      } @else {
        <span></span>
      }
    </ng-template>
    @if (v(); as v) {
      <ng-template #spendKpi>
        <div class="kpi big">
          <span class="label">{{ current() ? 'Spend this month' : 'Spent in ' + label() }}</span>
          <span class="value"><app-roll [cents]="v.spend" /></span>
          <div class="progress"><i [class.over]="v.spend > v.budget" [style.width.%]="v.spendPct"></i></div>
          <span class="sub">of {{ fmt(v.budget) }} (core {{ fmt(v.alloc.core) }} + fun {{ fmt(v.alloc.fun) }}@if (v.st.extra) { + extra income {{ fmt(v.st.extra) }} })</span>
          <div class="facts">
            @if (v.st.unplanned) { <span class="sub">includes {{ fmt(v.st.unplanned) }} unplanned</span> }
            @if (v.st.oneOff) { <span class="sub">plus {{ fmt(v.st.oneOff) }} one-off, from the sinking fund</span> }
            @if (v.verdict.total > v.spend) { <span class="sub">{{ fmt(v.verdict.total - v.spend) }} core costs still to come</span> }
            @if (current()) { <span class="sub">{{ daysLeft() }} days left</span> }
          </div>
        </div>
      </ng-template>
      <ng-template #funKpi>
        <div class="kpi" [class.bad]="v.funLeft < 0" [class.good]="v.funLeft >= 0">
          <span class="label">Fun left</span>
          <span class="value"><app-roll [cents]="v.funLeft" /></span>
          <span class="sub">
            @if (daysLeft() > 0 && v.funLeft > 0) { {{ fmt(v.funPerDay) }}/day for {{ daysLeft() }} days left }
            @else if (v.funLeft < 0) { over by {{ fmt(-v.funLeft) }} }
            @else { {{ fmt(v.st.fun) }} of {{ fmt(v.alloc.fun) }} used }
          </span>
          @if (v.funProjected !== null) { <span class="sub" [class.over]="v.funProjected > v.alloc.fun">on track for {{ fmt(v.funProjected) }}</span> }
        </div>
      </ng-template>
      <ng-template #takeoutKpi>
        <div class="kpi" [class.bad]="v.takeoutOver">
          <span class="label">Takeout</span>
          @if (v.caps) {
            <span class="value"><app-roll [cents]="v.takeout.cents" /></span>
            <div class="progress"><i [class.over]="v.takeoutOver" [style.width.%]="v.takeoutPct"></i></div>
            <span class="sub">of {{ fmt(v.caps.Takeout) }} cap</span>
            <span class="sub">{{ v.takeout.count }} orders</span>
          } @else {
            <span class="value"><app-roll [cents]="v.takeout.cents" /></span>
            <span class="sub">No cap this month</span>
            <span class="sub">{{ v.takeout.count }} orders</span>
          }
        </div>
      </ng-template>
      <ng-template #investKpi>
        <div class="kpi" [class.good]="v.leftOver >= 0" [class.bad]="v.leftOver < 0">
          <span class="label">Left over{{ current() ? ' so far' : '' }}</span>
          <span class="value"><app-roll [cents]="v.leftOver" /></span>
          <div class="progress" [class.over]="v.leftOver < 0"><i [class.over]="v.leftOver < 0" [style.width.%]="v.invPct"></i></div>
          <span class="sub">plan {{ fmt(v.alloc.investing + v.alloc.sinking) }}, to invest or save</span>
          <span class="sub">{{ v.received >= v.alloc.salary ? 'from ' + fmt(v.received) + ' income' : 'from the salary in Budget, ' + fmt(v.received) + ' arrived' }}</span>
        </div>
      </ng-template>
      <ng-template #paceCard>
      <section class="card">
        <div class="card-head">
          <h2>Discretionary spend vs pace</h2>
        </div>
        @if (records.error()) {
          <p class="err">Failed to load records.</p>
        } @else if (records.value()) {
          @if (daily().hasData) {
            <app-chart [option]="chart()" [height]="phone() ? 200 : 280" />
          } @else {
            <div class="empty"><app-pip scene="no-spending" /><strong>No spending yet</strong><span>Nothing recorded for {{ label() }}.</span></div>
          }
        } @else {
          <div class="skeleton" [style.height.px]="phone() ? 200 : 280"></div>
        }
      </section>
      </ng-template>
      <ng-template #calendarCard>
      @if (records.hasValue()) {
        <app-spend-calendar [month]="month()" [perDay]="perDay()" [rows]="calendarRows()" [day]="day()" [current]="current()" />
      }
      </ng-template>
      <ng-template #dueCard>
      @if (due().length || (!phone() && safe())) {
        <section class="card due" data-slide>
          <div class="card-head"><h2>Coming up</h2><a routerLink="/recurring">All recurring →</a></div>
          @if (!phone() && safe(); as s) {
            <a class="safe" routerLink="/forecast" [class.err]="s.belowZeroDay">{{ s.until ? 'Safe to spend until payday, ' + s.until : 'Safe to spend for the next 90 days' }}: {{ fmt(s.cents) }}</a>
          }
          <ul class="latest">
            @for (d of phone() ? due().slice(0, 3) : due(); track d.key) {
              <li>
                <div>
                  <div class="note">{{ d.label }}</div>
                  <small class="muted">{{ d.date }}</small>
                </div>
                <span class="num">{{ fmt(d.cents) }}</span>
              </li>
            }
          </ul>
        </section>
      }
      </ng-template>
      <ng-template #moneyCard>
      <section class="card" data-slide>
        <div class="card-head">
          <h2>Money &amp; goals</h2>
          @if (showClose() && allDone()) { <span class="badge">Month closed</span> }
          <div class="balances">
            @if (v.payroll !== null) { <span><span class="muted">Payroll</span>&ngsp;<b class="num">{{ fmt(v.payroll) }}</b></span> }
            @if (v.cash !== null) { <a routerLink="/cash"><span class="muted">Cash</span>&ngsp;<b class="num">{{ fmt(v.cash) }}</b></a> }
            <span><span class="muted">Savings</span>&ngsp;<b class="num">{{ fmt(v.sav.total) }}</b></span>
          </div>
        </div>
        <div class="rows">
          @for (g of v.goals; track g.key) {
            <div class="row goal" [class.done]="doneKeys().includes(g.key)">
              <span class="name">{{ g.label }}@if (g.set && g.eta) { <small class="muted">{{ g.eta }} {{ g.eta === 1 ? 'month' : 'months' }} to go</small> }</span>
              @if (g.set) {
                <span class="num" [class.met]="g.met">{{ fmt(g.have) }} @if (g.met) { met } @else { <span class="muted">/ {{ fmt(g.target) }}</span> }</span>
              } @else {
                <span class="muted">no goal set</span>
              }
              <ng-container *ngTemplateOutlet="xfer; context: { key: g.key }" />
              @if (g.set) { <div class="progress"><i [class.met]="g.met" [style.width.%]="g.pct"></i></div> }
            </div>
          }
          @if (v.invested !== null || (showClose() && transfer('invest'))) {
            <div class="row goal" [class.done]="doneKeys().includes('invest')">
              <span class="name">Invest</span>
              <span class="num">@if (v.invested !== null) { {{ fmt(v.invested) }} <span class="muted">invested</span> }</span>
              <ng-container *ngTemplateOutlet="xfer; context: { key: 'invest' }" />
            </div>
          }
        </div>
      </section>
      </ng-template>
      <ng-template #groupsCard>
        <section class="card">
          <div class="card-head">
            <h2>Spend by group</h2>
            @if (phone() && v.bars.length > 4) {
              <button type="button" class="link more" [attr.aria-expanded]="allGroups()" (click)="allGroups.set(!allGroups())">{{ allGroups() ? 'Show fewer' : 'Show all' }}</button>
            }
          </div>
          @if (!v.caps) {
            <p class="muted">{{ month() === cfg.value()!.caps.bufferMonth ? 'Buffer month, no target' : 'No caps before ' + cfg.value()!.caps.applyFrom }}</p>
          }
          @if (!v.bars.length) {
            <div class="empty"><app-pip scene="no-spending" /><strong>No spending yet</strong><span>Nothing recorded for {{ label() }}.</span></div>
          }
          <div class="rows links">
            @for (b of phone() && !allGroups() ? v.bars.slice(0, 4) : v.bars; track b.group) {
              <a class="row" [style.--dot]="b.color" routerLink="/analysis/{{ b.group }}" [queryParams]="{ month: month() }">
                <span class="name"><span class="dot" [class.hollow]="b.hollow"></span>{{ b.group }}</span>
                <span class="num" [class.err]="b.over">{{ fmt(b.cents) }}@if (b.target) { <span class="muted"> / {{ fmt(b.target) }}</span> }@if (trendOf(b.group); as t) { <span class="trend" [class.worse]="t.worse" [class.better]="!t.worse" title="vs average of prior months at this day">{{ t.text }}</span> }</span>
                <div class="progress"><i [class.over]="b.over" [style.width.%]="b.pct"></i>@if (b.mark !== null) { <b [style.left.%]="b.mark" title="cap"></b> }</div>
              </a>
            }
            @if (v.st.unplanned) {
              <a class="row" routerLink="/records" [queryParams]="{ month: month() }">
                <span class="name">Unplanned <small class="muted">reduces investing</small></span>
                <span class="num" [class.err]="v.st.unplanned > 0">{{ fmt(v.st.unplanned) }}</span>
              </a>
            }
          </div>
        </section>
      </ng-template>
      <ng-template #coreCard>
        <section class="card core">
          <div class="card-head"><h2>Core lines</h2></div>
          <div class="rows">
            @for (l of phone() && !allCore() ? v.lines.slice(0, 5) : v.lines; track l.key) {
              <div class="row">
                <span class="name">{{ l.label }}@if (l.wallet) { <span class="src" title="From records" aria-label="From records"><app-icon name="wallet" [size]="14" /></span> } @else { <span class="src muted" title="Entered by hand" aria-label="Entered by hand"><app-icon name="pencil" [size]="14" /></span> }@if (l.assumed) { <small class="muted">{{ current() ? 'not yet' : 'assumed' }}</small> }</span>
                <span class="num">
                  <span [class.err]="l.actual !== null && l.actual > l.plan">{{ l.actual === null ? '—' : fmt(l.actual) }}</span>
                  <span class="muted"> / {{ fmt(l.plan) }}</span>
                </span>
                <div class="progress"><i [class.over]="l.actual !== null && l.actual > l.plan" [style.width.%]="pct(l.actual ?? 0, l.plan)"></i></div>
              </div>
            }
          </div>
          @if (phone() && v.lines.length > 5) {
            <button type="button" class="more" [attr.aria-expanded]="allCore()" (click)="allCore.set(!allCore())">{{ allCore() ? 'Show fewer' : 'Show all' }}</button>
          }
        </section>
      </ng-template>
      <ng-template #accountsCard>
        @if (byAccount().length) {
          <section class="card">
            <div class="card-head"><h2>Spend by account</h2></div>
            <div class="rows links">
              @for (a of byAccount(); track a.key) {
                <a class="row" routerLink="/records" [queryParams]="{ month: month(), account: a.key }">
                  <span class="name">{{ a.key }}</span>
                  <span class="num">{{ fmt(a.cents) }}</span>
                  <div class="progress"><i [style.width.%]="a.pct"></i></div>
                </a>
              }
            </div>
          </section>
        }
      </ng-template>
      <ng-template #latestCard>
      <section class="card" data-slide>
        <div class="card-head">
          <h2>Latest records</h2>
          <a routerLink="/records">All records →</a>
        </div>
        @if (records.value() && !latest().length) {
          <div class="empty"><app-pip scene="no-records" /><strong>No records</strong><span>Nothing recorded for {{ label() }}.</span></div>
        }
        <ul class="latest records">
          @for (r of latest(); track r.id) {
            <li>
              <div>
                <div class="note">{{ r.note || r.category }}</div>
                <small class="muted">{{ dayLabel(r.dateUtc) }}</small>
              </div>
              <div class="amt">
                <span class="chip"><span class="dot" [class.hollow]="hollow(r.grp)" [style.--dot]="color(r.grp)"></span>{{ r.grp }}</span>
                <span class="num" [class.pos]="r.amountCents > 0">{{ fmt(r.amountCents) }}</span>
              </div>
            </li>
          }
        </ul>
      </section>
      </ng-template>

      <app-harbour [state]="scene()!" [months]="harbour()" [streak]="streak()" [month]="month()" [message]="words().message" [sub]="words().sub" (pick)="month.set($event)" />
      @if (current()) { <app-payday-plan data-slide [auto]="true" /> }
      @if (current() && planData(); as d) { <app-autopilot data-slide [cfg]="cfg.value()!" [data]="d" /> }

      @if (phone()) {
        <div class="hero kpis" data-slide>
          <ng-container [ngTemplateOutlet]="spendKpi" />
          <ng-container [ngTemplateOutlet]="funKpi" />
          @if (safe(); as s) {
            <a class="kpi" routerLink="/forecast" [class.bad]="s.belowZeroDay">
              <span class="label">Safe to spend</span>
              <span class="value"><app-roll [cents]="s.cents" /></span>
              <span class="sub">{{ s.until ? 'until payday, ' + s.until : 'for the next 90 days' }}</span>
            </a>
          }
        </div>
        @if (current()) { <app-notices data-slide [brief]="true" /> }
        <ng-container [ngTemplateOutlet]="dueCard" />
        @if (current()) { <app-challenge data-slide /> }
        <div class="seg tabs" role="tablist" aria-label="Month details" (keydown)="onTabKey($event)">
          @for (t of tabs; track t.id) {
            <button type="button" role="tab" [id]="'tab-' + t.id" aria-controls="month-panel" [attr.aria-selected]="tab() === t.id" [class.on]="tab() === t.id" [tabindex]="tab() === t.id ? 0 : -1" (click)="tab.set(t.id)">{{ t.label }}</button>
          }
        </div>
        <div id="month-panel" role="tabpanel" [attr.aria-labelledby]="'tab-' + tab()">
          @switch (tab()) {
            @case ('spending') {
              <div data-slide>
                <ng-container [ngTemplateOutlet]="calendarCard" />
                <ng-container [ngTemplateOutlet]="groupsCard" />
              </div>
              <button type="button" class="wide" [attr.aria-expanded]="spendingMore()" (click)="spendingMore.set(!spendingMore())">{{ spendingMore() ? 'Less on spending' : 'More on spending' }}</button>
              @if (spendingMore()) {
                <ng-container [ngTemplateOutlet]="paceCard" />
                <ng-container [ngTemplateOutlet]="accountsCard" />
                <ng-container [ngTemplateOutlet]="latestCard" />
              }
            }
            @case ('plan') {
              <div data-slide>
                <ng-container [ngTemplateOutlet]="coreCard" />
                <div class="hero kpis">
                  <ng-container [ngTemplateOutlet]="takeoutKpi" />
                  <ng-container [ngTemplateOutlet]="investKpi" />
                </div>
              </div>
            }
            @case ('money') {
              <ng-container [ngTemplateOutlet]="moneyCard" />
            }
          }
        </div>
      } @else {
        <div class="hero kpis" data-slide>
          <ng-container [ngTemplateOutlet]="spendKpi" />
          <ng-container [ngTemplateOutlet]="funKpi" />
          <ng-container [ngTemplateOutlet]="takeoutKpi" />
          <ng-container [ngTemplateOutlet]="investKpi" />
        </div>
        @if (current()) { <app-challenge data-slide /> }
        @if (current()) { <app-notices data-slide /> }

        <div class="pair" data-slide>
          <ng-container [ngTemplateOutlet]="paceCard" />
          <ng-container [ngTemplateOutlet]="calendarCard" />
        </div>

        <ng-container [ngTemplateOutlet]="dueCard" />
        <ng-container [ngTemplateOutlet]="moneyCard" />

        <div class="cols" data-slide>
          <ng-container [ngTemplateOutlet]="groupsCard" />
          <ng-container [ngTemplateOutlet]="coreCard" />
          <ng-container [ngTemplateOutlet]="accountsCard" />
        </div>

        <ng-container [ngTemplateOutlet]="latestCard" />
      }
    } @else if (!error()) {
      <div class="skeleton sk-world"></div>
      <div class="hero kpis">
        <div class="skeleton sk-kpi" style="grid-column: span 2"></div>
        @for (i of [1, 2, 3]; track i) {
          <div class="skeleton sk-kpi"></div>
        }
      </div>
      <div class="skeleton sk-card"></div>
    }
    @if (recap(); as r) {
      <app-month-story [month]="r.month" (closed)="stopRecap()" />
    }
  `,
})
export class Month {
  protected fmt = fmt;
  protected pct = pct;
  protected phone = phone;
  protected tabs = TABS;
  protected tab = monthTab;
  protected spendingMore = spendingMore;
  protected allGroups = signal(false);
  protected allCore = signal(false);
  protected dayLabel = dayLabel;
  protected color = groupColor;
  protected hollow = (g: string) => HOLLOW.has(g);
  private api = inject(Api);
  protected refresh = inject(Refresh);
  private router = inject(Router);
  private toast = inject(Toast);
  protected month = signal(athensMonth(new Date().toISOString()));
  protected label = computed(() =>
    new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(this.month() + '-01T00:00:00Z')),
  );
  protected cfg = live({ loader: () => this.api.shownConfig() });
  protected summary = live({ loader: () => this.api.summary() });
  private actuals = live({ loader: () => this.api.actuals() });
  /** Null until everything Autopilot needs is there: a plan from half the data would be wrong. */
  protected planData = computed(() => (this.summary.hasValue() && this.actuals.hasValue() ? { ...this.summary.value(), typed: this.actuals.value() } : null));
  private recurring = live({ loader: () => this.api.recurring() });
  private challenge = live({ loader: () => this.api.challenge() });
  protected streak = computed(() => (this.challenge.hasValue() ? (this.challenge.value()?.streak ?? 0) : 0));
  private accounts = live({ loader: () => this.api.accounts() });
  protected records = live({
    params: () => this.month(),
    loader: ({ params: month }) => this.api.records({ month }),
  });
  private prevRecords = live({
    params: () => this.month(),
    loader: ({ params }) => {
      const [y, m] = params.split('-').map(Number);
      const months = [1, 2, 3].map((i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
      return Promise.all(months.map((month) => this.api.records({ month })));
    },
  });
  private cash = live({ loader: () => this.api.cash() });
  private meta = live({ loader: () => this.api.meta() });
  protected close = live({ params: () => this.month(), loader: ({ params }) => this.api.monthClose(params) });
  protected doneKeys = signal<string[]>([]);
  protected allDone = computed(() => {
    const t = (this.close.value()?.transfers ?? []).filter((x) => !x.optional);
    return t.length > 0 && t.every((x) => this.doneKeys().includes(x.key));
  });
  protected showClose = computed(() => {
    const { cur, day } = this.elapsed();
    return this.month() < cur || (this.month() === cur && day >= 25);
  });
  private now = signal(Date.now());
  protected updated = computed(() => {
    const t = this.meta.value()?.lastSync;
    if (!t) return '';
    const min = Math.max(0, Math.floor((this.now() - new Date(t).getTime()) / 60000));
    return min < 1 ? 'Updated just now' : min < 60 ? `Updated ${min} min ago` : min < 1440 ? `Updated ${Math.floor(min / 60)} h ago` : `Updated ${Math.floor(min / 1440)} d ago`;
  });
  // sync runs hourly; three missed runs means it is failing, which is otherwise only logged server-side
  protected stale = computed(() => {
    const t = this.meta.value()?.lastSync;
    return !!t && this.refresh.walletAvailable() && this.now() - new Date(t).getTime() > 3 * 3_600_000;
  });
  /** The open recap; focus returns to the button that opened it. */
  protected recap = signal<{ month: string; opener: HTMLElement | null } | null>(null);
  protected hasRecap = computed(() => this.month() < this.elapsed().cur && !!this.summary.value()?.spend[this.month()]);
  /** Last month's recap, offered while looking at the current month. */
  protected lastRecap = computed(() => {
    const last = addMonths(this.month(), -1);
    return this.current() && this.summary.value()?.spend[last] ? last : null;
  });
  protected error = computed(() => !!(this.cfg.error() || this.summary.error()));

  constructor() {
    const id = setInterval(() => this.now.set(Date.now()), 60000);
    inject(DestroyRef).onDestroy(() => clearInterval(id));
    effect(() => this.doneKeys.set(this.close.value()?.done ?? []));
    // a signal, not the snapshot: a recap link can arrive while Month is already open
    const params = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((p) => (p.get('recap') === '1' ? p : null))));
    effect(() => {
      const p = params();
      if (p) untracked(() => this.openRecapFromUrl(p.get('month')));
    });
  }

  /** A recap needs a complete month: the linked one, else the picked one, else last month. */
  private openRecapFromUrl(asked: string | null) {
    const cur = athensMonth(new Date().toISOString());
    let month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : this.month();
    if (month >= cur) month = addMonths(cur, -1);
    this.month.set(month);
    this.recap.set({ month, opener: null });
    this.router.navigate([], { queryParams: { recap: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected playRecap(e: Event, month = this.month()) {
    this.recap.set({ month, opener: e.currentTarget as HTMLElement });
  }

  protected onTabKey(e: KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = (TABS.findIndex((t) => t.id === this.tab()) + step + TABS.length) % TABS.length;
    this.tab.set(TABS[i]!.id);
    ((e.currentTarget as HTMLElement).children[i] as HTMLElement).focus();
  }

  protected stopRecap() {
    this.recap()?.opener?.focus();
    this.recap.set(null);
  }

  protected transfer = (key: string) => this.close.value()?.transfers.find((t) => t.key === key);

  protected async toggleDone(key: string, origin: Element) {
    const wasDone = this.allDone();
    const prev = this.doneKeys();
    const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
    this.doneKeys.set(next);
    if (!wasDone && this.allDone()) burst(origin);
    try {
      await this.api.setMonthClose(this.month(), next);
    } catch (e: any) {
      this.doneKeys.set(prev);
      this.toast.show(e?.error?.error ?? 'Could not save', 'err');
    }
  }

  private elapsed = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    const total = new Date(y, m, 0).getDate();
    const now = athensDay(new Date(this.now()).toISOString());
    const cur = now.slice(0, 7);
    const day = cur === this.month() ? Number(now.slice(8)) : cur > this.month() ? total : 0;
    return { total, day, cur, isCurrent: cur === this.month() };
  });
  protected daysLeft = computed(() => this.elapsed().total - this.elapsed().day);
  protected current = computed(() => this.elapsed().isCurrent);
  protected day = computed(() => this.elapsed().day);

  protected v = computed(() => {
    const cfg = this.cfg.value();
    const sum = this.summary.value();
    if (!cfg || !sum) return null;
    const cells = sum.spend[this.month()] ?? {};
    const groupSpend = Object.fromEntries(Object.entries(cells).map(([g, c]) => [g, c.cents]));
    const st = monthStatus(cfg, groupSpend, this.actuals.value()?.[this.month()] ?? {}, sum.linked?.[this.month()], sum.income[this.month()], sum.big?.[this.month()]);
    const skip = new Set([...cfg.wallet.excludedGroups, 'Income']);
    const shown = Object.entries(groupSpend).filter(([g, c]) => !skip.has(g) && c > 0);
    // everything that left, as Pip counts it; unspent reservations are not spend, so they are not in here
    const { total, day, isCurrent } = this.elapsed();
    const lines = isCurrent ? soFar(st.lines) : st.lines;
    const core = lines.reduce((s, l) => s + (l.actual ?? 0), 0);
    const spend = core + st.fun + st.unplanned;
    const leftOver = st.leftOver + st.core - core;
    const caps = capsFor(this.month(), cfg);
    const max = Math.max(1, ...shown.map(([, c]) => c), ...Object.values(caps ?? {}));
    const bars = shown
      .map(([group, cents]) => {
        const target = (caps as Record<string, number> | null)?.[group] ?? 0;
        return { group, cents, target, color: groupColor(group), hollow: HOLLOW.has(group), over: !!target && cents > target, pct: (cents / max) * 100, mark: target ? (target / max) * 100 : null };
      })
      .sort((a, b) => b.cents - a.cents);
    const takeout = cells['Takeout'] ?? { cents: 0, count: 0 };
    const byName = Object.fromEntries((this.accounts.value() ?? []).map((a) => [a.name, a.balanceCents ?? 0]));
    const { investmentAccounts, payrollAccount } = cfg.allocation;
    const sav = savings(cfg, byName);
    const g = cfg.allocation.goals;
    const goals = [
      { key: 'emergency', label: 'Emergency fund', ...sav.emergency, ...g.emergency },
      { key: 'sinking', label: 'Sinking fund', ...sav.sinking, ...g.sinking },
    ].map((x) => ({ ...x, set: x.target > 0 && x.accounts.length > 0, met: x.target > 0 && x.have >= x.target, pct: pct(x.have, x.target), eta: goalEta(x.target - x.have, x.perMonth) }));
    const alloc = allocation(cfg);
    const budget = alloc.core + alloc.fun + st.extra;
    const funLeft = alloc.fun - st.fun;
    return {
      verdict: monthVerdict(cfg, st, { day, total, current: isCurrent }),
      received: sum.income[this.month()] ?? 0,
      st, lines, leftOver, spend, bars, caps, takeout, alloc, goals, sav, budget, funLeft,
      funPerDay: Math.round(funLeft / Math.max(1, this.daysLeft())),
      funProjected: isCurrent && day < total ? projectMonthEnd(st.fun, day, total) : null,
      invested: investmentAccounts.length ? investmentAccounts.reduce((s, n) => s + (byName[n] ?? 0), 0) : null,
      payroll: payrollAccount && payrollAccount in byName ? byName[payrollAccount] : null,
      // what the last count says, else what Wallet says
      cash: this.cash.hasValue() && this.cash.value().hasAccount ? (this.cash.value().pocketCents ?? this.cash.value().walletCents) : null,
      spendPct: pct(spend, budget),
      invPct: pct(Math.abs(leftOver), alloc.investing + alloc.sinking),
      takeoutOver: !!caps && takeout.cents > caps.Takeout,
      takeoutPct: caps ? pct(takeout.cents, caps.Takeout) : 0,
    };
  });

  protected scene = computed(() => {
    const v = this.v();
    if (!v) return null;
    return mood({
      level: v.verdict.level, early: v.verdict.early, left: v.verdict.left, funPlanCents: v.alloc.fun,
      current: this.current(), hour: Number(athensHour.format(this.now())), month: this.month(),
    });
  });

  /** A house for each month, judged from what this page already loaded. */
  protected harbour = computed(() => {
    const cfg = this.cfg.value();
    const sum = this.summary.value();
    return cfg && sum ? harbourMonths(cfg, sum, this.actuals.value() ?? {}, athensDay(new Date(this.now()).toISOString())) : [];
  });

  /** Pip's line: only what the numbers on this page already say. */
  protected words = computed(() => {
    const v = this.v();
    if (!v) return { message: '', sub: '' };
    const { alloc, st } = v;
    const { level, budget, total, projected, left, keep } = v.verdict;
    const current = this.current();
    if (!current && !this.day()) return { message: 'This month has not started yet.', sub: `Budget planned: ${fmt(budget)}.` };
    if (level === 'none') return { message: 'No budget planned yet.', sub: 'Set core costs and fun money in Budget.' };
    const funOver = fmt(st.fun - alloc.fun);
    if (!current) {
      const spent = `${this.label()}: spent ${fmt(total)} of ${fmt(budget)}.`;
      if (level === 'deficit') return { message: `You spent ${fmt(-keep)} more than you earned.`, sub: spent };
      if (level === 'over') return { message: `You went ${fmt(-left)} over budget.`, sub: alloc.salary > 0 ? `You still kept ${fmt(keep)} of that month's income.` : spent };
      if (level === 'funOver') return { message: `Within budget, but fun went ${funOver} over.`, sub: spent };
      return { message: left ? `Within budget, with ${fmt(left)} to spare.` : 'You finished right on budget.', sub: spent };
    }
    const days = this.daysLeft();
    const count = `${days} ${days === 1 ? 'day' : 'days'}`;
    const remaining = days ? `${count} left` : 'Last day of the month';
    switch (level) {
      case 'deficit':
        return { message: `This month costs ${fmt(-keep)} more than you earn.`, sub: `${remaining}. Income counted: ${fmt(st.income)}.` };
      case 'over':
        return { message: `${fmt(-left)} over budget.`, sub: alloc.salary > 0 ? `You still keep ${fmt(keep)} of this month's income.` : `${remaining}.` };
      case 'heading':
        return { message: `On track to go ${fmt(projected - budget)} over budget.`, sub: left > 0 ? `${fmt(left)} left for ${count}. Slowing down now fixes it.` : `${remaining}.` };
      case 'funOver':
        return { message: `Within budget, but fun is ${funOver} over.`, sub: `${fmt(left)} left in total, ${days ? remaining : 'last day of the month'}.` };
      default: {
        if (!left) return { message: "You're right on budget.", sub: `${remaining}.` };
        const sub = days ? `${remaining}, ${fmt(Math.floor(left / days))} a day. Core costs still to come are set aside.` : `${remaining}.`;
        return { message: `You're within budget, ${fmt(left)} free to spend.`, sub };
      }
    }
  });

  private forecast = live({ params: () => this.current() || undefined, loader: () => this.api.forecast() });

  protected safe = computed(() => {
    const f = this.current() && this.forecast.hasValue() ? this.forecast.value().forecast : null;
    return f && { cents: f.safeCents, belowZeroDay: f.belowZeroDay, until: f.nextPayday && dueDate.format(new Date(f.nextPayday)) };
  });

  protected due = computed(() => {
    if (!this.current() || !this.recurring.hasValue()) return [];
    const { items, yearly } = this.recurring.value();
    const today = athensDay(new Date(this.now()).toISOString());
    return [
      ...items.filter((i) => !i.late).map((i) => ({ key: i.merchant, label: i.note, nextDay: i.nextDay, cents: i.cents })),
      ...(yearly?.bills ?? []).filter((b) => daysBetween(today, b.nextDay) <= 60).map((b) => ({ key: `yearly:${b.label}:${b.nextDay}`, label: b.label, nextDay: b.nextDay, cents: b.cents })),
    ]
      .sort((a, b) => a.nextDay.localeCompare(b.nextDay))
      .slice(0, 5)
      .map((d) => ({ ...d, date: dueDate.format(new Date(d.nextDay)) }));
  });

  private spendRows = computed(() => {
    const cfg = this.cfg.value();
    return cfg ? (this.records.value() ?? []).filter((r) => isSpend(r, cfg)) : [];
  });

  private trend = computed(() => {
    const cfg = this.cfg.value();
    const prev = this.prevRecords.value();
    if (!cfg || !prev) return {};
    const { total, day, isCurrent } = this.elapsed();
    return trendToDay(this.spendRows(), prev.map((rs) => rs.filter((r) => isSpend(r, cfg))), isCurrent ? day : total);
  });

  protected trendOf(group: string) {
    const t = this.trend()[group];
    if (!t) return null;
    if (t.avgCents <= 0) return t.cents > 0 ? { text: 'new', worse: true } : null;
    const p = Math.round(((t.cents - t.avgCents) / t.avgCents) * 100);
    return p === 0 ? null : { text: `${p > 0 ? '▲' : '▼'} ${Math.abs(p)}%`, worse: p > 0 };
  }

  protected byAccount = computed(() => {
    const rows = breakdown(this.spendRows().filter((r) => !r.account.startsWith('local:')), (r) => r.account);
    const max = Math.max(1, ...rows.map((r) => r.cents));
    return rows.map((r) => ({ ...r, pct: pct(r.cents, max) }));
  });

  protected latest = computed(() =>
    (this.records.value() ?? [])
      .filter((r) => !r.isDup)
      .sort((a, b) => b.dateUtc.localeCompare(a.dateUtc))
      .slice(0, 5),
  );

  // fun and unplanned only: core lines such as rent land on one day and make a linear pace meaningless
  private discretionary = computed(() => {
    const cfg = this.cfg.value();
    const planned = cfg ? plannedGroups(cfg) : new Set<string>();
    const fun = cfg ? funGroups(cfg, this.actuals.value()?.[this.month()], this.summary.value()?.linked?.[this.month()]) : [];
    return (grp: string) => !planned.has(grp) || fun.includes(grp);
  });

  protected calendarRows = computed(() => {
    const from = this.cfg.value()?.allocation.oneOffFrom || Infinity;
    return this.spendRows().map((r) => ({
      id: r.id, day: Number(athensDay(r.dateUtc).slice(8)), label: r.note || r.category, group: r.grp,
      cents: r.amountCents, core: !!r.coreKey || -r.amountCents >= from || !this.discretionary()(r.grp),
    }));
  });

  protected perDay = computed(() => {
    const perDay = new Array<number>(this.elapsed().total).fill(0);
    for (const c of this.calendarRows()) {
      if (!c.core && c.day >= 1 && c.day <= perDay.length) perDay[c.day - 1] -= c.cents;
    }
    return perDay;
  });

  protected daily = computed(() => {
    const { total, day, isCurrent } = this.elapsed();
    const upTo = day > 0 ? day : total;
    let acc = 0;
    const cum = this.perDay().slice(0, upTo).map((c) => (acc += c));
    return { total, upTo, cum, today: isCurrent ? day : null, hasData: acc !== 0 };
  });

  protected chart = computed(() => {
    // Reads the theme so the chart recomputes on toggle; the getComputedStyle reads below are not reactive.
    isDark();
    const symbol = currencySymbol();
    const d = this.daily();
    const budget = this.v()?.alloc.fun ?? 0;
    const at = d.today !== null && d.today < d.total ? d.today : null;
    const days = Array.from({ length: d.total }, (_, i) => String(i + 1));
    const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const accent = css('--accent'), muted = css('--muted');
    const eur = (c: number) => fmt(Math.round(c));
    return {
      grid: { left: 8, right: 16, top: 40, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', valueFormatter: (c: number | null) => (c == null ? '—' : eur(c)) },
      xAxis: { type: 'category', data: days, boundaryGap: false },
      yAxis: { type: 'value', axisLabel: { formatter: (c: number) => symbol + Math.round(c / 100) } },
      series: [
        {
          name: 'Spent', type: 'line', data: d.cum, color: accent, symbol: 'none',
          areaStyle: { color: accent, opacity: 0.12 },
          markLine: d.today
            ? { silent: true, symbol: 'none', label: { formatter: 'today', color: muted, position: 'insideEndTop' }, lineStyle: { color: muted, type: 'solid', width: 1 }, data: [{ xAxis: d.today - 1 }] }
            : undefined,
        },
        { name: 'Budget pace', type: 'line', data: days.map((_, i) => Math.round((budget * (i + 1)) / d.total)), color: muted, symbol: 'none', lineStyle: { type: 'dashed', width: 1.5 } },
        ...(at === null ? [] : [{
          name: 'Projected', type: 'line', color: accent, symbol: 'none', connectNulls: true, lineStyle: { type: 'dotted', width: 1.5 },
          data: days.map((_, i) => (i === at - 1 ? d.cum[at - 1] : i === d.total - 1 ? projectMonthEnd(d.cum[at - 1], at, d.total) : null)),
        }]),
      ],
    };
  });

  protected addExpense() {
    this.router.navigate(['/records'], { queryParams: { add: 1 }, queryParamsHandling: 'merge' });
  }
}
