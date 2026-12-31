import { Component, computed, effect, inject, linkedSignal, resource, signal, type Resource } from '@angular/core';
import { coreActuals, soFar } from '../../../shared/src/budget.ts';
import { currencySymbol, fmt, parseMoney } from './format.ts';
import { Api, type Actuals as Typed } from './api';
import { currentMonth, monthLabel } from './format';
import { CoreLink, type CoreLine } from './core-link';
import { Icon } from './ui/icons';
import { MoneyInput } from './ui/money-input';
import { MonthPicker } from './ui/month-picker';
import { Pip } from './ui/pip';
import { Refresh } from './ui/refresh';
import { Toast } from './ui/toast';


const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

const cents = (cells: Record<string, { cents: number }> = {}) => Object.fromEntries(Object.entries(cells).map(([g, c]) => [g, c.cents]));

// keeps the last value while reloading, so cards and the open dialog stay in place after a change
const latest = <T>(res: Resource<T | undefined>) =>
  linkedSignal<T | undefined, T | undefined>({ source: () => (res.hasValue() ? res.value() : undefined), computation: (v, prev) => v ?? prev?.value });

@Component({
  selector: 'app-actuals',
  imports: [CoreLink, Icon, MoneyInput, MonthPicker, Pip],
  template: `
    <div class="page-head">
      <h1>Core actuals</h1>
      <div class="actions"><app-month-picker [(month)]="month" /></div>
    </div>

    @if (cfg(); as cfg) {
      <div class="cards">
        @for (a of lines(); track a.key) {
          <div class="card line">
            <div class="top">
              <strong>{{ a.label }}</strong>
              <div class="badges">
                @if (a.wallet) { <span class="src" title="From records" aria-label="From records"><app-icon name="wallet" [size]="14" /></span> }
                @else { <span class="src muted" title="Entered by hand" aria-label="Entered by hand"><app-icon name="pencil" [size]="14" /></span> }
                @if (a.wallet) {
                  @for (src of sources(a.key)?.split(', ') ?? []; track src) {
                    <span class="badge" style="font-size:var(--fs-xs)">{{ src }}</span>
                  }
                }
              </div>
            </div>
            <div class="amt">
              <span class="big" [class.bad]="over(a)">{{ fmt(a.actual ?? 0) }}</span>
              <span class="muted">of {{ fmt(a.plan) }}</span>
              @if (a.assumed) { <span class="muted sm assumed">{{ current() ? 'not yet' : 'assumed' }}</span> }
            </div>
            <div class="progress"><i [class.over]="over(a)" [style.width.%]="pct(a)"></i></div>
            @if (a.linked && !a.wallet) {
              <span class="muted sm only">From linked transactions{{ typed()[month()]?.[a.key] ? ', instead of ' + fmt(typed()[month()]![a.key]!) + ' typed' : '' }}</span>
            } @else {
              <label class="entry">
                <span class="muted sm" [class.plain]="!a.wallet">{{ a.wallet ? '+ cash' : 'Actual' }}</span>
                <span class="affix" [attr.data-pre]="currencySymbol()">
                  <input appMoney type="text" [placeholder]="a.wallet ? '0' : a.assumed && !current() ? eur(a.plan) : ''" [value]="eur(typed()[month()]?.[a.key])" (change)="save(month(), a.key, $event)" (keydown.enter)="blur($event)" />
                </span>
                @if (saved() === month() + a.key) { <span class="ok"><app-icon name="check" [size]="14" /> saved</span> }
              </label>
              @if (a.linked) { <span class="muted sm extra">{{ fmt(a.linked) }} from linked transactions</span> }
            }
            <button type="button" class="tx" [attr.aria-label]="'Transactions for ' + a.label" (click)="openLine(a, $event)">Transactions</button>
          </div>
        } @empty {
          <div class="empty"><app-pip scene="no-records" /><strong>No core lines</strong></div>
        }
      </div>

      @if (idle().length) {
        <div class="idle">
          <span class="muted sm">Not expected this month</span>
          @for (l of idle(); track l.key) {
            <button type="button" class="tx" [attr.aria-label]="'Transactions for ' + l.label" (click)="openLine(l, $event)">{{ l.label }}</button>
          }
        </div>
      }

      <h2 class="yr">{{ year() }} by month</h2>
      <div class="scroll yr">
        <table class="sticky-first">
          <thead>
            <tr>
              <th>Month</th>
              @for (l of cfg.coreExpenses; track l.key) { <th class="num">{{ l.label }}</th> }
            </tr>
          </thead>
          <tbody>
            @for (m of yearMonths(); track m) {
              <tr [class.cur]="m === now">
                <td class="strong">{{ short(m) }}</td>
                @for (l of cfg.coreExpenses; track l.key) {
                  <td class="num" [class.walletcell]="wallet(l.source)">
                    @if (cellSums()[m]?.[l.key]; as sum) { <span class="wsum">{{ fmt(sum) }}</span> }
                    @else if (wallet(l.source)) { <span class="wsum">{{ fmt(0) }}</span> }
                    @if (wallet(l.source) || !cellSums()[m]?.[l.key]) {
                      <input class="cell" [placeholder]="wallet(l.source) ? '+ cash' : ''" [value]="eur(typed()[m]?.[l.key])" (change)="save(m, l.key, $event)" (keydown.enter)="blur($event)" [attr.aria-label]="l.label + ' ' + m" />
                    }
                    @if (saved() === m + l.key) { <app-icon name="check" [size]="12" /> }
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else {
      <div class="skeleton" style="height: 10rem"></div>
    }
    @if (open(); as o) {
      <app-core-link [line]="o.line" [month]="month()" [actual]="openActual()" [typedCents]="typed()[month()]?.[o.line.key]" (changed)="reload()" (closed)="close()" />
    }
  `,
  styles: `
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: var(--sp-4); margin-bottom: var(--sp-5); }
    .line { margin: 0; display: flex; flex-direction: column; gap: var(--sp-2); padding: var(--sp-4); }
    .top { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-2); flex-wrap: wrap; }
    .badges { display: flex; gap: var(--sp-1); flex-wrap: wrap; align-items: center; }
    .top .badge { margin: 0; cursor: default; }
    .amt { display: flex; align-items: baseline; gap: var(--sp-2); }
    .big { font-size: var(--fs-lg); font-weight: 650; }
    .big.bad { color: var(--bad); }
    .entry { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-1); }
    .entry .affix { margin-left: auto; }
    .sm { font-size: var(--fs-xs); }
    .ok { color: var(--good); font-size: var(--fs-xs); display: inline-flex; align-items: center; gap: 2px; }
    .src { display: inline-flex; align-items: center; margin-left: 6px; vertical-align: middle; color: var(--accent); }
    .src.muted { color: var(--muted); }
    td.walletcell { color: var(--muted); }
    .wsum { display: block; }
    .tx { min-height: 44px; }
    .line .tx { margin-top: auto; }
    .idle { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-5); }
    td input.cell { width: 5.5rem; }
    /* phone: the cards above edit any month through the picker; a month x line matrix does not fit */
    @media (max-width: 640px) { .yr { display: none; } .cards { grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); } }
    @media (max-width: 640px) { td input.cell { width: 4.5rem; min-width: 0; } th, td { padding-inline: var(--sp-2); } th { min-width: 4.5rem; } }
    /* phone: name and amount, bar, then input and button on one row */
    @media (max-width: 640px) {
      .line { flex-flow: row wrap; align-items: center; padding: var(--sp-3); }
      .top { flex: 1 1 6rem; min-width: 0; overflow-wrap: anywhere; }
      .badges { display: none; }
      .amt { display: grid; grid-template-columns: auto auto; justify-content: end; column-gap: var(--sp-1); margin-left: auto; }
      .big { font-size: var(--fs); }
      .amt .muted { font-size: var(--fs-xs); }
      .amt .assumed { grid-column: 1 / -1; justify-self: end; line-height: 1.2; }
      .progress { flex: 0 0 100%; }
      .entry { position: relative; margin: 0; }
      .entry .affix input { width: 5rem; }
      .plain { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      .ok { position: absolute; right: var(--sp-1); top: calc(-1 * var(--sp-2)); background: var(--surface); }
      .line .tx { flex: 1 1 7rem; margin: 0; }
      .only { flex: 1 1 9rem; }
      .line .only + .tx { flex: 0 0 auto; margin-left: auto; }
      .extra { order: 1; flex: 0 0 100%; }
    }
    td .app-icon, td app-icon { color: var(--good); vertical-align: middle; }
    tr.cur td, tr.cur td:first-child { background: var(--accent-soft); }
  `,
})
export class Actuals {
  protected fmt = fmt;
  protected currencySymbol = currencySymbol;
  protected now = currentMonth();
  private api = inject(Api);
  private toast = inject(Toast);
  private refresh = inject(Refresh);
  protected month = signal(currentMonth());
  protected current = computed(() => this.month() === currentMonth());
  protected year = computed(() => this.month().slice(0, 4));
  protected yearMonths = computed(() => MONTHS.map((m) => `${this.year()}-${m}`));
  protected short = (m: string) => monthLabel(m).split(' ')[0].slice(0, 3);
  protected cfg = latest(resource({ params: () => this.refresh.tick(), loader: () => this.api.config() }));
  private summary = latest(resource({ params: () => this.refresh.tick(), loader: () => this.api.summary() }));
  protected open = signal<{ line: CoreLine; opener: HTMLElement } | null>(null);
  protected typed = signal<Typed>({});
  protected saved = signal('');

  constructor() {
    effect(() => {
      this.refresh.tick();
      this.api.actuals().then((a) => this.typed.set(a), (e) => this.toast.show(e?.error?.error ?? 'Load failed', 'err'));
    });
  }

  protected lines = computed(() => {
    const cfg = this.cfg();
    const m = this.month();
    if (!cfg) return [];
    const lines = coreActuals(cfg, cents(this.summary()?.spend[m]), this.typed()[m] ?? {}, this.summary()?.linked?.[m]);
    return this.current() ? soFar(lines) : lines;
  });
  /** Lines without a card this month can still get a transaction linked. */
  protected idle = computed(() =>
    (this.cfg()?.coreExpenses ?? [])
      .filter((l) => !this.lines().some((a) => a.key === l.key))
      .map((l) => ({ key: l.key, label: l.label, plan: l.plan, wallet: this.wallet(l.source) })));
  /** The amount above each cell of the year table: what the card shows, less the typed amount in the input. */
  protected cellSums = computed(() => {
    const cfg = this.cfg();
    if (!cfg) return {};
    // zeros list every line, standing or not
    const none = Object.fromEntries(cfg.coreExpenses.map((l) => [l.key, 0]));
    return Object.fromEntries(this.yearMonths().map((m) => {
      const lines = coreActuals(cfg, cents(this.summary()?.spend[m]), none, this.summary()?.linked?.[m]);
      return [m, Object.fromEntries(lines.map((a) => [a.key, a.wallet ? (a.actual ?? 0) : a.linked]))];
    }));
  });
  protected openActual = computed(() => this.lines().find((a) => a.key === this.open()?.line.key)?.actual ?? 0);

  protected openLine({ key, label, wallet, plan }: CoreLine, e: Event) {
    this.open.set({ line: { key, label, wallet, plan }, opener: e.currentTarget as HTMLElement });
  }
  protected close() {
    this.open()?.opener.focus();
    this.open.set(null);
  }
  protected reload() {
    this.refresh.tick.update((n) => n + 1);
  }

  protected wallet = (src: string) => src.startsWith('wallet:');
  protected sources = (key: string) => this.cfg()?.coreExpenses.find((l) => l.key === key)?.source.slice(7).split('+').join(', ');
  protected eur = (c?: number) => (c === undefined ? '' : String(c / 100));
  protected over = (a: { plan: number; actual: number | null }) => (a.actual ?? 0) > a.plan;
  protected pct = (a: { plan: number; actual: number | null }) => (a.plan > 0 ? Math.min(100, ((a.actual ?? 0) / a.plan) * 100) : 0);
  protected blur = (e: Event) => (e.target as HTMLInputElement).blur();

  protected async save(m: string, key: string, e: Event) {
    const raw = (e.target as HTMLInputElement).value;
    const cents = parseMoney(raw);
    if (raw.trim() !== '' && cents === null) {
      (e.target as HTMLInputElement).value = this.eur(this.typed()[m]?.[key]);
      return void this.toast.show('Not a number: ' + raw.trim(), 'err');
    }
    try {
      await this.api.setActual(m, key, cents);
    } catch (err: any) {
      return void this.toast.show(err?.error?.error ?? 'Save failed', 'err');
    }
    this.typed.update((t) => {
      const row = { ...t[m] };
      if (cents === null) delete row[key];
      else row[key] = cents;
      return { ...t, [m]: row };
    });
    this.refresh.tick.update((n) => n + 1);
    this.saved.set(m + key);
    setTimeout(() => this.saved() === m + key && this.saved.set(''), 1500);
  }
}
