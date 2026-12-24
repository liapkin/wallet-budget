import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { isPocket } from '../../../shared/src/cash.ts';
import { athensDay } from '../../../shared/src/month.ts';
import type { Config } from '../../../shared/src/types.ts';
import { Api, type Row } from './api';
import { currencySymbol, fmt, groupDot, isoDay, parseMoney } from './format';
import { MoneyInput } from './ui/money-input';
import { Pip } from './ui/pip';
import { cashPlace } from './place-facts';
import { PlaceScene } from './ui/harbour/place';
import { hidden } from './ui/privacy';
import { live, Refresh } from './ui/refresh';
import { Roll } from './ui/roll';
import { Toast } from './ui/toast';

/** 'YYYY-MM-DDTHH:mm' in Athens, the form's date value. */
const athensMinute = (ms: number) => new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Athens' }).slice(0, 16).replace(' ', 'T');
type CashButton = NonNullable<Config['cashButtons']>[number];
const withdrawal = (r: Row) => r.type === 'Income' && r.grp === 'Cash withdrawal';

@Component({
  selector: 'app-cash',
  imports: [MoneyInput, Pip, PlaceScene, Roll, RouterLink],
  styles: `
    :host { display: block; }
    @media (min-width: 1100px) { .cols { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-4); align-items: start; } }
    .big { display: block; font-size: 2.56rem; font-weight: 700; line-height: 1.2; overflow-wrap: anywhere; }
    .label { color: var(--muted); font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; }
    form { display: flex; gap: var(--sp-2); align-items: end; margin-top: var(--sp-4); }
    form label { flex: 1; min-width: 0; }
    form .affix { display: flex; }
    form .affix input { flex: 1; width: 100%; min-height: 44px; text-align: left; }
    button, .link { min-height: 44px; }
    .gap p { margin: var(--sp-3) 0 var(--sp-2); font-weight: 700; }
    .stats { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); margin-bottom: var(--sp-4); }
    .stats .kpi { padding: var(--sp-3); }
    .stats .value { font-size: var(--fs-lg); overflow-wrap: anywhere; }
    h3 { margin: var(--sp-3) 0 0; font-size: var(--fs-xs); color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-3); min-height: 44px; padding: var(--sp-1) 0; }
    li + li { border-top: 1px dashed var(--border); }
    li > div { min-width: 0; overflow-wrap: anywhere; }
    li small { display: flex; align-items: center; gap: var(--sp-1); color: var(--muted); font-size: var(--fs-xs); }
    li .dot { width: 8px; height: 8px; }
    li > span { font-weight: 700; white-space: nowrap; }
    .picks { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
    .picks > div { display: flex; gap: var(--sp-1); max-width: 100%; }
    .pick { display: flex; gap: var(--sp-2); align-items: center; min-width: 0; overflow-wrap: anywhere; }
    .add { flex-wrap: wrap; }
    .add label { min-width: 8rem; }
    .add input { width: 100%; min-height: 44px; }
  `,
  template: `
    <div class="lead">
    <div class="page-head">
      <h1>Cash</h1>
      @if (data.value()?.hasAccount) {
        <div class="actions"><button type="button" class="primary" (click)="add()">Add cash expense</button></div>
      }
    </div>
    @if (scene(); as s) { <app-place [place]="s.place" [mood]="s.mood" [message]="s.message" [sub]="s.sub" /> }
    </div>
    @if (data.error()) {
      <p class="err">Could not load your cash. <button type="button" (click)="data.reload()">Retry</button></p>
    } @else if (!data.hasValue()) {
      <div class="card" role="status" aria-label="Loading"><div class="skeleton" style="height: 10rem"></div></div>
    } @else if (!data.value()!.hasAccount) {
      <div class="card empty">
        <app-pip scene="no-records" /><strong>No account named Cash in Wallet</strong>
        <span>If it is hidden, show it again. <a class="link" routerLink="/goals">Open Goals</a></span>
      </div>
    } @else {
      @let c = data.value()!;
      <div class="cols">
      <div>
      <section class="card">
        <span class="label">{{ c.count ? 'In your pocket' : "Wallet's balance" }}</span>
        <app-roll class="big" [cents]="(c.count ? c.pocketCents : c.walletCents) ?? 0" />
        <div class="muted">
          @if (c.count) {
            Counted {{ fmt(c.count.cents) }} on {{ day(c.count.at) }}.
            @if (c.walletCents !== null && c.walletCents !== c.pocketCents) { Wallet says {{ fmt(c.walletCents) }}. Your count is used in every total here. }
          }
          @else { Count your cash once and this follows your real pocket from then on. }
        </div>
        <form (submit)="save($event)">
          <label class="field">Count my cash
            <span class="affix" [attr.data-pre]="currencySymbol()"><input name="counted" appMoney type="text" required /></span>
          </label>
          <button class="primary" [disabled]="busy()">Save</button>
        </form>
        <div class="gap" role="status">
          @if (gap(); as g) {
            @if (g.cents > 0) {
              <p>{{ fmt(g.cents) }} less than expected. Add it as an expense?</p>
              <button type="button" (click)="addGap(g.cents)">Add it as an expense</button>
            } @else if (g.cents < 0) {
              <p>{{ fmt(-g.cents) }} more than expected. Check for a withdrawal or cash income that is missing.</p>
            } @else {
              <p>Matches.</p>
            }
          }
        </div>
      </section>

      @if (buttons(); as list) {
        <section class="card quick">
          <div class="card-head">
            <h2>Quick cash</h2>
            @if (list.length) { <button type="button" [attr.aria-pressed]="editing()" (click)="editing.set(!editing())">{{ editing() ? 'Done' : 'Edit' }}</button> }
          </div>
          @if (list.length) {
            <div class="picks">
              @for (b of list; track $index) {
                <div>
                  <button type="button" class="pick" (click)="use(b)">{{ b.label }} <strong>{{ fmt(b.cents) }}</strong></button>
                  @if (editing()) { <button type="button" [attr.aria-label]="'Remove ' + b.label" [disabled]="saving()" (click)="removeButton($index)">Remove</button> }
                </div>
              }
            </div>
          } @else {
            <p class="muted">Save what you often pay in cash, such as a haircut, and add it with one tap.</p>
          }
          @if ((editing() || !list.length) && list.length < 12) {
            <form class="add" (submit)="addButton($event)">
              <label class="field">Label <input name="label" type="text" maxlength="60" required /></label>
              <label class="field">Amount
                <span class="affix" [attr.data-pre]="currencySymbol()"><input name="amount" appMoney type="text" required /></span>
              </label>
              <button [disabled]="saving()">Add</button>
            </form>
          }
        </section>
      }

      <div class="stats">
        <div class="kpi"><div class="label">Taken out this month</div><div class="value">{{ fmt(sums().out) }}</div></div>
        <div class="kpi"><div class="label">Spent this month</div><div class="value">{{ fmt(sums().spent) }}</div></div>
      </div>
      </div>

      @if (days().length) {
        <section class="card">
          <div class="card-head"><h2>Last 60 days</h2></div>
          @for (d of days(); track d.day) {
            <div class="day">
              <h3>{{ isoDay(d.day) }}</h3>
              <ul>
                @for (r of d.rows; track r.id) {
                  <li>
                    <div>
                      <strong>{{ r.note || label(r) }}</strong>
                      @if (r.note) { <small><span class="dot" [style.--dot]="dot(r)"></span>{{ label(r) }}</small> }
                    </div>
                    <span [class.pos]="r.type === 'Income'">{{ (r.amountCents < 0 ? '−' : '+') + fmt(abs(r.amountCents)) }}</span>
                  </li>
                }
              </ul>
            </div>
          }
        </section>
      } @else {
        <div class="card empty"><app-pip scene="no-records" /><strong>No cash records yet</strong><span>Cash expenses and withdrawals of the last 60 days show here.</span></div>
      }
      </div>
    }
  `,
})
export class Cash {
  private api = inject(Api);
  private router = inject(Router);
  private toast = inject(Toast);
  private tick = inject(Refresh).tick;
  protected fmt = fmt;
  protected isoDay = isoDay;
  protected abs = Math.abs;
  protected currencySymbol = currencySymbol;
  protected data = live({ loader: () => this.api.cash() });
  private meta = live({ loader: () => this.api.meta() });
  private config = live({ loader: () => this.api.config() });
  protected buttons = computed(() => (this.config.hasValue() ? (this.config.value()!.cashButtons ?? []) : null));
  protected editing = signal(false);
  protected saving = signal(false);
  protected busy = signal(false);
  /** The result of the last count on this visit; null before a first count has anything to compare with. */
  protected gap = signal<{ cents: number } | null>(null);

  private records = computed(() => (this.data.hasValue() ? this.data.value()!.records.filter(isPocket) : []));
  protected days = computed(() => {
    const days = new Map<string, Row[]>();
    for (const r of [...this.records()].sort((a, b) => b.dateUtc.localeCompare(a.dateUtc))) {
      const day = athensDay(r.dateUtc);
      days.set(day, [...(days.get(day) ?? []), r]);
    }
    return [...days].map(([day, rows]) => ({ day, rows }));
  });
  protected sums = computed(() => {
    const month = athensDay().slice(0, 7);
    const excluded = this.meta.value()?.excludedGroups ?? [];
    let out = 0, spent = 0;
    for (const r of this.records()) {
      if (!athensDay(r.dateUtc).startsWith(month)) continue;
      if (withdrawal(r)) out += r.amountCents;
      else if (r.type === 'Expenses' && !excluded.includes(r.grp)) spent -= r.amountCents;
    }
    return { out, spent };
  });

  protected scene = computed(() => {
    if (!this.data.hasValue() || !this.data.value()!.hasAccount) return null;
    const c = this.data.value()!;
    const from = athensDay(new Date(Date.now() - 6 * 864e5).toISOString());
    const paid = this.records().filter((r) => r.type === 'Expenses' && athensDay(r.dateUtc) >= from).length;
    return cashPlace((c.count ? c.pocketCents : c.walletCents) ?? 0, paid, hidden());
  });

  protected day = (at: string) => isoDay(athensDay(at));
  protected label = (r: Row) => (withdrawal(r) ? 'Withdrawal' : r.grp || 'Unclassified');
  protected dot = (r: Row) => groupDot(r.grp).dot;

  protected async save(e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const cents = parseMoney(form.querySelector('input')!.value);
    if (cents === null || cents < 0) return void this.toast.show('Enter the amount you counted', 'err');
    this.busy.set(true);
    try {
      const saved = await this.api.countCash(cents);
      this.data.set(saved);
      this.gap.set(saved.gapCents === null ? null : { cents: saved.gapCents });
      form.reset();
      this.tick.update((n) => n + 1); // the balance in the top bar follows the count
      this.toast.show('Cash counted');
    } catch (err: any) {
      this.toast.show(err?.error?.error ?? 'Save failed', 'err');
    } finally {
      this.busy.set(false);
    }
  }

  protected use({ label, cents }: CashButton) {
    this.add({ cents, note: label, day: athensDay() });
  }

  protected async addButton(e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const label = (form.elements.namedItem('label') as HTMLInputElement).value.trim();
    const cents = parseMoney((form.elements.namedItem('amount') as HTMLInputElement).value);
    if (!label || cents === null || cents <= 0) return void this.toast.show('Enter a label and an amount', 'err');
    if (await this.saveButtons((list) => [...list, { label, cents }], 'Button saved')) form.reset();
  }

  protected removeButton(index: number) {
    void this.saveButtons((list) => list.filter((_, i) => i !== index), 'Button removed');
  }

  private async saveButtons(change: (list: CashButton[]) => CashButton[], done: string): Promise<boolean> {
    if (this.saving()) return false;
    this.saving.set(true);
    try {
      const config = await this.api.config();
      this.config.set(await this.api.saveConfig({ ...config, cashButtons: change(config.cashButtons ?? []) }));
      this.toast.show(done);
      return true;
    } catch (err: any) {
      this.toast.show(err?.error?.error ?? 'Save failed', 'err');
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  // router state, not the URL: a note and an amount must not end up in history or logs
  protected add(entry?: object) {
    void this.router.navigate(['/records'], { queryParams: { add: 1 }, state: { account: 'Cash', ...(entry && { entry }) } });
  }

  protected addGap(cents: number) {
    // dated before the count, which already excludes this money; dated now it would lower the pocket twice
    const when = athensMinute(Date.parse(this.data.value()!.count!.at) - 60_000);
    this.add({ cents, note: 'Cash not tracked', day: when.slice(0, 10), when });
  }
}
