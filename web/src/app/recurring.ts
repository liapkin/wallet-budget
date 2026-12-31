import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { endedKey, type RecurringItem } from '../../../shared/src/recurring.ts';
import type { YearlyBill } from '../../../shared/src/types.ts';
import { Api } from './api';
import { currencySymbol, fmt, groupColor, HOLLOW, isoDay as day, parseMoney, relativeDay as relative } from './format';
import { MoneyInput } from './ui/money-input';
import { recurringPlace } from './place-facts';
import { PlaceScene } from './ui/harbour/place';
import { Pip } from './ui/pip';
import { live, Refresh } from './ui/refresh';
import { Toast } from './ui/toast';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

@Component({
  selector: 'app-recurring',
  imports: [MoneyInput, Pip, PlaceScene, RouterLink],
  styles: `
    .dot { margin-right: var(--sp-2); }
    .title { flex: 1; text-align: left; }
    .group { display: block; font-size: var(--fs-sm); font-weight: 400; }
    .group a { color: var(--muted); text-decoration: none; display: inline-flex; align-items: center; }
    @media (hover: hover) { .group a:hover { text-decoration: underline; } }
    .rise { display: block; color: var(--bad); font-size: var(--fs-sm); }
    .when { display: block; font-size: var(--fs-sm); }
    .kpi .value.name { font-size: var(--fs-lg); }
    ul { list-style: none; margin: 0 0 var(--sp-4); padding: 0; }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); padding: var(--sp-2) 0; border-bottom: 1px dashed var(--border); }
    li > span:first-child { flex: 1 1 10rem; min-width: 0; overflow-wrap: anywhere; }
    .form { align-items: flex-end; margin: 0; }
    .form .field { min-width: 0; }
    button { min-width: 44px; min-height: 44px; }
    h3 { margin-top: 0; }
    @media (max-width: 640px) {
      /* the row is the 44px target: the link's hit area covers both of its lines */
      /* with large text the date wraps before a name is split mid-word */
      table.stack.compact tbody > tr { grid-template-columns: minmax(min-content, 1fr) auto; }
      .compact td { overflow-wrap: break-word; white-space: normal; }
      .compact .stack-title { position: relative; grid-row: 1 / span 2 !important; }
      .compact .when { display: inline; margin-left: var(--sp-2); }
      .group a::after { content: ''; position: absolute; inset: 0; }
      .form > * { flex: 1 1 100%; }
      .form > .half { flex: 1 1 0; }
      li > span:first-child { flex-basis: 6rem; }
      .kpis > :nth-child(2) { order: 1; grid-column: 1 / -1; }
      .kpis > :nth-child(n + 3) { grid-column: auto !important; }
      li > button { margin-left: auto; }
    }
  `,
  template: `
    <div class="page-head"><h1>Recurring</h1></div>
    @if (scene(); as s) { <app-place [place]="s.place" [mood]="s.mood" [message]="s.message" [sub]="s.sub" /> }
    @if (data.error()) {
      <p class="err">Could not load recurring payments. <button type="button" (click)="data.reload()">Retry</button></p>
    } @else if (!data.hasValue()) {
      <div class="card" role="status" aria-label="Loading"><div class="skeleton" style="height: 12rem"></div></div>
    } @else if (!data.value()!.items.length) {
      <div class="card empty"><app-pip scene="no-records" /><strong>No recurring payments yet</strong><span>A payment counts after three regular charges.</span></div>
    } @else {
      @let d = data.value()!;
      <div class="kpis">
        <div class="kpi"><div class="label">Per month</div><div class="value">{{ fmt(d.totalCents) }}</div></div>
        @if (active()[0]; as next) { <div class="kpi"><div class="label">Next due</div><div class="value name">{{ next.note }}</div><div class="sub">{{ relative(next.nextDay) }}</div></div> }
        <div class="kpi"><div class="label">Price rises</div><div class="value">{{ rises() }}</div></div>
      </div>
      @if (active().length) {
      <div class="scroll">
        <table class="stack compact">
          <thead><tr><th>Payment</th><th>Next due</th><th class="num">Amount</th><th class="num">Times seen</th></tr></thead>
          <tbody>
            @for (i of active(); track i.merchant) {
              <tr>
                <!-- one child: the global last-row rule makes this cell flex and right-aligned -->
                <td class="stack-title"><div class="title">
                  {{ i.note }}
                  <span class="group"><a [routerLink]="['/analysis', i.group]"><span class="dot" [class.hollow]="hollow.has(i.group)" [style.--dot]="color(i.group)"></span>{{ i.group }}</a></span>
                </div></td>
                <td class="stack-side"><div>{{ day(i.nextDay) }}<span class="when muted">{{ relative(i.nextDay) }}</span></div></td>
                <td class="num stack-main">
                  <div>{{ i.range ? 'about ' : '' }}{{ fmt(i.cents) }}@if (i.range; as r) { <span class="when muted">{{ fmt(r.lowCents) }} to {{ fmt(r.highCents) }}</span> }@if (i.everyMonths) { <span class="when muted">every {{ i.everyMonths }} months</span> }@if (i.rise; as r) { <span class="rise">▲ up from {{ fmt(r.fromCents) }}</span> }</div>
                </td>
                <td class="num" data-label="Times seen">{{ i.count }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <p class="muted">Estimated from past records.</p>
      }
      @if (late().length) {
        <section class="card late">
          <div class="card-head"><h2>Late or ended?</h2></div>
          <p class="muted">Not in the monthly total. A new payment brings a bill back.</p>
          <ul>
            @for (i of late(); track i.merchant) {
              <li>
                <span>{{ i.note }}<span class="when muted">last paid {{ day(i.lastDay) }}, was due {{ day(i.nextDay) }}</span></span>
                <span class="num">{{ fmt(i.cents) }}</span>
                <button type="button" class="ghost" [disabled]="saving()" [attr.aria-label]="'Ended: ' + i.note" (click)="end(i)">Ended</button>
              </li>
            }
          </ul>
        </section>
      }
    }
    @if (yearly(); as y) {
      <section class="card yearly">
        <div class="card-head"><h2>Yearly bills</h2></div>
        <p class="totals"><strong>{{ fmt(y.yearCents) }}</strong> per year. Set aside <strong>{{ fmt(y.monthCents) }}</strong> a month.</p>
        @if (sinking(); as s) {
          @if (s.perMonth && y.monthCents > s.perMonth) { <p class="short">Your sinking fund gets {{ fmt(s.perMonth) }} a month, {{ fmt(y.monthCents - s.perMonth) }} short.</p> }
          @if (s.irregulars > 0) { <p class="muted">Includes {{ fmt(s.irregulars) }} of other irregular costs from Budget.</p> }
        }
        @if (y.bills.length) {
          <ul class="bills">
            @for (b of y.bills; track $index) {
              <li>
                <span>{{ b.label }}<span class="when muted">{{ day(b.nextDay) }}, {{ relative(b.nextDay) }}</span></span>
                <span class="num">{{ fmt(b.cents) }}</span>
                <button type="button" class="ghost danger" [disabled]="saving()" [attr.aria-label]="'Delete ' + b.label" (click)="remove(b)">Delete</button>
              </li>
            }
          </ul>
        }
        @if (y.suggestions.length) {
          <ul class="suggestions">
            @for (b of y.suggestions; track $index) {
              <li>
                <span>Looks yearly: {{ b.label }}, {{ fmt(b.cents) }}, around {{ b.day }} {{ months[b.month - 1] }}</span>
                <button type="button" [disabled]="saving()" [attr.aria-label]="'Add ' + b.label" (click)="addBill(b)">Add</button>
              </li>
            }
          </ul>
        }
        <h3>Add a yearly bill</h3>
        <form class="form" (submit)="submit($event)">
          <label class="field">Label<input name="label" autocomplete="off" maxlength="80" required /></label>
          <label class="field">Amount<span class="affix" [attr.data-pre]="currencySymbol()"><input name="amount" appMoney type="text" required /></span></label>
          <label class="field half">Day<select name="day">@for (d of days; track d) { <option [value]="d">{{ d }}</option> }</select></label>
          <label class="field half">Month<select name="month">@for (m of months; track m) { <option [value]="$index + 1">{{ m }}</option> }</select></label>
          <button class="primary" type="submit" [disabled]="saving()">Add bill</button>
        </form>
      </section>
    }
  `,
})
export class Recurring {
  private api = inject(Api);
  private toast = inject(Toast);
  private tick = inject(Refresh).tick;
  protected currencySymbol = currencySymbol;
  protected months = MONTHS;
  protected days = Array.from({ length: 31 }, (_, i) => i + 1);
  protected saving = signal(false);
  protected fmt = fmt;
  protected color = groupColor;
  protected hollow = HOLLOW;
  protected day = day;
  protected relative = relative;
  protected data = live({ loader: () => this.api.recurring() });
  private items = computed(() => (this.data.hasValue() ? this.data.value()!.items : []));
  protected active = computed(() => this.items().filter((i) => !i.late));
  protected late = computed(() => this.items().filter((i) => i.late));
  protected rises = computed(() => this.active().filter((i) => i.rise).length);
  protected yearly = computed(() => (this.data.hasValue() ? this.data.value()!.yearly : undefined));
  protected scene = computed(() => {
    if (!this.data.hasValue()) return null;
    const payments = [...this.data.value()!.items, ...(this.yearly()?.bills ?? [])];
    return payments.length ? recurringPlace(payments) : null;
  });
  private cfg = live({ loader: () => this.api.shownConfig() });
  protected sinking = computed(() => {
    if (!this.cfg.hasValue()) return null;
    const a = this.cfg.value()!.allocation;
    return { perMonth: a.goals.sinking.perMonth, irregulars: a.annualIrregulars };
  });

  protected async end(i: RecurringItem) {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.dismissNotice(endedKey(i));
      this.tick.update((n) => n + 1);
      this.toast.show(`${i.note} marked as ended`);
    } catch (e: any) {
      this.toast.show(e?.error?.error ?? 'Save failed', 'err');
    } finally {
      this.saving.set(false);
    }
  }

  protected async submit(e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    const label = field('label').trim();
    const cents = parseMoney(field('amount'));
    if (!label || !cents || cents < 0) return this.toast.show('Enter a label and an amount', 'err');
    if (await this.addBill({ label, cents, month: Number(field('month')), day: Number(field('day')) })) form.reset();
  }

  protected addBill = (b: YearlyBill) =>
    this.saveBills((bills) => [...bills, { label: b.label, cents: b.cents, month: b.month, day: b.day }], 'Yearly bill added');

  protected remove = (b: YearlyBill) =>
    this.saveBills((bills) => {
      const at = bills.findIndex((x) => x.label === b.label && x.cents === b.cents && x.month === b.month && x.day === b.day);
      return bills.filter((_, i) => i !== at);
    }, 'Yearly bill deleted');

  private async saveBills(change: (bills: YearlyBill[]) => YearlyBill[], saved: string): Promise<boolean> {
    if (this.saving()) return false;
    this.saving.set(true);
    try {
      const config = await this.api.config();
      await this.api.saveConfig({ ...config, yearlyBills: change(config.yearlyBills ?? []) });
      this.tick.update((n) => n + 1);
      this.toast.show(saved);
      return true;
    } catch (e: any) {
      this.toast.show(e?.error?.error ?? 'Save failed', 'err');
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
