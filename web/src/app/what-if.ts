import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { goalEta, savings } from '../../../shared/src/budget.ts';
import { whatIf, type Forecast } from '../../../shared/src/forecast.ts';
import { project } from '../../../shared/src/projection.ts';
import { Api } from './api';
import { currencySymbol, fmt, isoDay, parseMoney, val } from './format';
import { Combo, type ComboOption } from './ui/combo';
import { MoneyInput } from './ui/money-input';
import { Refresh } from './ui/refresh';
import { phone } from './ui/viewport';

const GOALS = [['emergency', 'Emergency fund'], ['sinking', 'Sinking fund']] as const;
const amount = (typed: string) => Math.max(0, parseMoney(typed) ?? 0);

/** Bills changed or dropped and more put aside, on the forecast in the browser. Nothing is stored. */
@Component({
  selector: 'app-what-if',
  imports: [Combo, MoneyInput],
  styles: `
    :host { display: block; }
    summary { display: flex; align-items: center; min-height: 44px; cursor: pointer; }
    summary h2 { margin: 0; }
    summary::after { content: '▸'; margin-left: auto; color: var(--muted); }
    details[open] summary::after { content: '▾'; }
    summary::-webkit-details-marker { display: none; }
    summary { list-style: none; }
    .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: var(--sp-4); }
    .cols > div { display: flex; flex-direction: column; gap: var(--sp-2); min-width: 0; }
    h3 { margin: 0; font-size: var(--fs-sm); }
    .change { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--sp-2); }
    .seg button, app-combo ::ng-deep .trigger, .affix input, .reset { min-height: 44px; }
    .affix { display: flex; }
    .affix input { flex: 1; width: 100%; text-align: left; }
    .cancel { max-height: 15rem; overflow-y: auto; }
    .cancel label { display: flex; align-items: center; gap: var(--sp-3); min-height: 44px; cursor: pointer; }
    .cancel input { width: 1.25rem; height: 1.25rem; flex: none; }
    .cancel span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .cancel b { white-space: nowrap; }
    .result, .goals { margin-top: var(--sp-4); }
    .result div, .goals li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 var(--sp-3); padding: var(--sp-2) 0; border-top: 1px dashed var(--border); }
    .result s { color: var(--muted); text-decoration: none; }
    .result s::after { content: ' →'; }
    .result b { margin-left: 0.5ch; }
    ul { list-style: none; padding: 0; }
    .warn { font-weight: 700; }
    .foot { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-3); margin-top: var(--sp-3); }
  `,
  template: `
    <section class="card">
      <details [open]="!phone()">
        <summary><h2>What if</h2></summary>
        <div class="cols">
          <div>
            @if (monthly().length) {
              <h3>Change a bill</h3>
              <app-combo [options]="billOptions()" [(value)]="bill" placeholder="Pick a bill" ariaLabel="Bill to change" />
              <div class="change">
                <div class="seg" role="group" aria-label="Direction">
                  <button type="button" [class.on]="up()" [attr.aria-pressed]="up()" (click)="up.set(true)">Up</button>
                  <button type="button" [class.on]="!up()" [attr.aria-pressed]="!up()" (click)="up.set(false)">Down</button>
                </div>
                <span class="affix" [attr.data-pre]="currencySymbol()"><input class="by" appMoney type="text" aria-label="Change per payment" placeholder="By" [value]="by()" (input)="by.set(val($event))" /></span>
              </div>
            }
            <h3>Save more each month</h3>
            <span class="affix" [attr.data-pre]="currencySymbol()"><input class="save" appMoney type="text" aria-label="Save more each month" [value]="save()" (input)="save.set(val($event))" /></span>
          </div>
          @if (bills().length) {
            <div>
              <h3>Cancel bills</h3>
              <div class="cancel">
                @for (b of bills(); track b.label) {
                  <label>
                    <input type="checkbox" [checked]="cancelled().includes(b.label)" (change)="cancel(b.label)" />
                    <span>{{ b.label }}</span><b>{{ fmt(b.cents) }}{{ b.yearly ? ' a year' : '' }}</b>
                  </label>
                }
              </div>
            </div>
          }
        </div>
        <div role="status">
          @if (preview(); as then) {
            <div class="result">
              <div><span>Safe to spend</span><span><s>{{ fmt(forecast().safeCents) }}</s> <b>{{ fmt(then.safeCents) }}</b></span></div>
              <div><span>Lowest point</span><span><s>{{ fmt(forecast().lowest.cents) }}</s> <b>{{ fmt(then.lowest.cents) }}</b></span></div>
            </div>
            @if (negativeDay(); as d) { <p class="err warn">With these changes the balance goes below zero on {{ day(d) }}.</p> }
          }
          @if (goals().length) {
            <ul class="goals">
              @for (g of goals(); track g.label) {
                <li><span>{{ g.label }}</span><b>{{ months(g.then) }}{{ g.then !== g.now && g.now !== null ? ' instead of ' + g.now : '' }}</b></li>
              }
            </ul>
          }
          @if (invested(); as i) { <p class="muted">{{ fmt(i.monthly) }} a month invested for 10 years: about {{ fmt(i.cents) }} in today's money</p> }
        </div>
        <div class="foot">
          <span class="muted">Only a preview. Nothing is saved.</span>
          <button type="button" class="reset" [disabled]="!dirty()" (click)="reset()">Reset</button>
        </div>
      </details>
    </section>
  `,
})
export class WhatIfCard {
  forecast = input.required<Forecast>();
  private api = inject(Api);
  private tick = inject(Refresh).tick;
  protected fmt = fmt;
  protected val = val;
  protected day = isoDay;
  protected phone = phone;
  protected currencySymbol = currencySymbol;
  private cfg = resource({ params: () => this.tick(), loader: () => this.api.config() });
  private accounts = resource({ params: () => this.tick(), loader: () => this.api.accounts() });

  protected bill = signal<string | null>(null);
  protected up = signal(true);
  protected by = signal('');
  protected save = signal('');
  protected cancelled = signal<string[]>([]);

  /** One row per bill, at the amount of its next payment. */
  protected bills = computed(() => {
    const bills = new Map<string, { label: string; cents: number; yearly: boolean }>();
    for (const e of this.forecast().events) {
      if (e.kind !== 'income' && !bills.has(e.label)) bills.set(e.label, { label: e.label, cents: -e.cents, yearly: e.kind === 'yearly' });
    }
    return [...bills.values()];
  });
  protected monthly = computed(() => this.bills().filter((b) => !b.yearly));
  protected billOptions = computed<ComboOption[]>(() => this.monthly().map((b) => ({ value: b.label, label: b.label, hint: fmt(b.cents) })));

  private delta = computed(() => (this.bill() ? (this.up() ? 1 : -1) * amount(this.by()) : 0));
  private saveMore = computed(() => amount(this.save()));
  protected dirty = computed(() => !!(this.bill() || this.by() || this.save() || this.cancelled().length));
  readonly preview = computed(() =>
    this.delta() || this.saveMore() || this.cancelled().length
      ? whatIf(this.forecast(), { billChanges: this.delta() ? [{ label: this.bill()!, deltaCents: this.delta() }] : [], cancelled: this.cancelled(), saveMoreCents: this.saveMore() })
      : null);
  protected negativeDay = computed(() => this.preview()?.days.find((d) => d.cents < 0)?.day);

  /** Unmet goals; the extra saving goes to the first one. */
  protected goals = computed(() => {
    if (!this.cfg.hasValue() || !this.accounts.hasValue()) return [];
    const cfg = this.cfg.value()!;
    const have = savings(cfg, Object.fromEntries(this.accounts.value()!.map((a) => [a.name, a.balanceCents ?? 0])));
    return GOALS.map(([key, label]) => ({ label, gap: have[key].target - have[key].have, perMonth: cfg.allocation.goals[key].perMonth, set: !!cfg.allocation.goals[key].accounts.length }))
      .filter((g) => g.set && g.gap > 0)
      .map((g, i) => ({ label: g.label, now: goalEta(g.gap, g.perMonth), then: goalEta(g.gap, g.perMonth + (i ? 0 : this.saveMore())) }));
  });
  protected months = (n: number | null) => (n === null ? 'No monthly amount' : `${n} ${n === 1 ? 'month' : 'months'}`);

  /** What the changes free or put aside in a month, if invested instead. */
  protected invested = computed(() => {
    if (!this.cfg.hasValue() || !this.preview()) return null;
    const freed = this.bills().reduce((sum, b) => {
      if (this.cancelled().includes(b.label)) return sum + (b.yearly ? Math.round(b.cents / 12) : b.cents);
      return b.label === this.bill() && !b.yearly ? sum - Math.max(this.delta(), -b.cents) : sum;
    }, 0);
    // extra saving that fills a goal is not invested as well
    const monthly = freed + (this.goals().length ? 0 : this.saveMore());
    if (monthly <= 0) return null;
    const { grossReturn, ter, inflation } = this.cfg.value()!.investing;
    const { rows } = project({
      annualInvesting: monthly * 12, years: 10, grossReturn, ter, inflation,
      tradingCostPerYear: 0, netSalaryGrowth: 0, houseFundFirst: false, houseFundReturn: 0, houseCash: 0,
    });
    return { monthly, cents: rows.at(-1)!.real };
  });

  protected cancel(label: string) {
    this.cancelled.update((c) => (c.includes(label) ? c.filter((l) => l !== label) : [...c, label]));
  }

  protected reset() {
    this.bill.set(null);
    this.up.set(true);
    this.by.set('');
    this.save.set('');
    this.cancelled.set([]);
  }
}
