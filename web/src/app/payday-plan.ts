import { Component, computed, inject, input } from '@angular/core';
import { athensDay } from '../../../shared/src/month.ts';
import { Api } from './api';
import { fmt, isoDay } from './format';
import { live, Refresh } from './ui/refresh';
import { Toast } from './ui/toast';

/** `<app-payday-plan [auto]="true">` shows only just after payday; `false` whenever there is a plan. */
@Component({
  selector: 'app-payday-plan',
  styles: `
    :host { display: block; }
    .split { display: flex; height: 1.25rem; gap: 2px; border-radius: var(--r); overflow: hidden; background: var(--surface-2); margin-bottom: var(--sp-2); }
    .split > i { min-width: 0; }
    ul { list-style: none; margin: 0; padding: 0; }
    .rows > li { border-top: 1px dashed var(--border); }
    .rows > li:first-child { border-top: 0; }
    .row, summary { display: flex; align-items: center; gap: var(--sp-3); min-height: 44px; padding: var(--sp-1) 0; }
    summary, label.row { cursor: pointer; }
    .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    small { display: block; color: var(--muted); font-size: var(--fs-xs); }
    .amt { font-weight: 700; text-align: right; white-space: nowrap; }
    .mark { display: flex; justify-content: center; flex: none; width: 1.25rem; }
    input { width: 1.25rem; height: 1.25rem; margin: 0; }
    summary .name::after { content: ' ▸'; color: var(--muted); }
    details[open] summary .name::after { content: ' ▾'; }
    summary { list-style: none; }
    summary::-webkit-details-marker { display: none; }
    .bills { padding: 0 0 var(--sp-2) calc(1.25rem + var(--sp-3)); font-size: var(--fs-sm); color: var(--muted); }
    .bills li { display: flex; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-1) 0; }
    .bills span:first-child { min-width: 0; overflow-wrap: anywhere; }
    .bills span:last-child { white-space: nowrap; }
    .short { margin: var(--sp-2) 0 0; font-weight: 700; }
    .how { margin: var(--sp-2) 0 0; font-size: var(--fs-sm); }
  `,
  template: `
    @if (plan(); as p) {
      <section class="card">
        <div class="card-head"><h2>Payday plan</h2><span class="muted">{{ fmt(balance()) }} on {{ data.value()!.account }}</span></div>
        <div class="split" aria-hidden="true">
          @for (s of parts(); track $index) { <i [style.flex-grow]="s.cents" [style.background]="s.color"></i> }
        </div>
        <ul class="rows">
          <li>
            <details>
              <summary>
                <span class="mark"><span class="dot" [style.--dot]="colors.bills"></span></span>
                <span class="name">{{ p.nextPayday ? 'Bills until ' + day(p.nextPayday) : 'Bills, next 30 days' }}</span>
                <span class="amt">{{ fmt(p.billsCents) }}</span>
              </summary>
              <ul class="bills">
                @for (b of p.bills; track $index) { <li><span>{{ day(b.day) }} {{ b.label }}</span><span>{{ fmt(-b.cents) }}</span></li> }
                @empty { <li>Nothing scheduled.</li> }
              </ul>
            </details>
          </li>
          <li class="row">
            <span class="mark"><span class="dot" [style.--dot]="colors.everyday"></span></span>
            <span class="name">Everyday spending</span>
            <span class="amt">{{ fmt(p.everydayCents) }}</span>
          </li>
          @for (t of moves(); track t.key) {
            <li>
              <label class="row">
                <span class="mark"><input type="checkbox" [attr.aria-label]="'Done: ' + t.label" (change)="done(t.key, t.label, $event)" /></span>
                <span class="name"><span class="dot" [style.--dot]="colors.transfers"></span> {{ t.label }}<small>{{ t.from }} to {{ t.to }}{{ t.optional ? ', optional' : '' }}</small></span>
                <span class="amt">{{ fmt(t.cents) }}@if (t.cents < t.wantedCents) { <small>of {{ fmt(t.wantedCents) }}</small> }</span>
              </label>
            </li>
          }
          @if (!p.shortCents) {
            <li class="row">
              <span class="mark"><span class="dot" [style.--dot]="colors.left"></span></span>
              <span class="name">Left</span>
              <span class="amt">{{ fmt(p.leftCents) }}</span>
            </li>
          }
        </ul>
        @if (p.shortCents) { <p class="err short">Short by {{ fmt(p.shortCents) }} before the next payday.</p> }
        @if (moves().length) { <p class="muted how">Make the transfers in your bank, then tick them here.</p> }
      </section>
    } @else if (!auto() && data.status() === 'loading') {
      <div class="card" role="status" aria-label="Loading"><div class="skeleton" style="height: 20rem"></div></div>
    }
  `,
})
export class PaydayPlan {
  auto = input(false);
  private api = inject(Api);
  private toast = inject(Toast);
  private tick = inject(Refresh).tick;
  protected fmt = fmt;
  protected day = isoDay;
  protected colors = { bills: 'var(--c1)', everyday: 'var(--c2)', transfers: 'var(--c4)', left: 'var(--c3)' };
  protected data = live({ loader: () => this.api.payday() });

  protected plan = computed(() => {
    const plan = this.data.hasValue() ? this.data.value()!.plan : null;
    return plan && (!this.auto() || plan.paidOn) ? plan : null;
  });
  // short: there are no transfers, and a shortfall is money the balance does not have
  protected moves = computed(() => (this.plan()!.shortCents ? [] : this.plan()!.transfers.filter((t) => t.cents > 0)));
  protected parts = computed(() => {
    const p = this.plan()!;
    return [
      { cents: p.billsCents, color: this.colors.bills },
      { cents: p.everydayCents, color: this.colors.everyday },
      ...this.moves().map((t) => ({ cents: t.cents, color: this.colors.transfers })),
      { cents: p.leftCents, color: this.colors.left },
    ].filter((s) => s.cents > 0);
  });
  protected balance = computed(() => this.parts().reduce((sum, s) => sum + s.cents, 0) - this.plan()!.shortCents);

  /** The transfers are last month's month-end ones, so they are marked in that month's close. */
  protected async done(key: string, label: string, e: Event) {
    const box = e.target as HTMLInputElement;
    const [y, m] = athensDay().split('-').map(Number) as [number, number];
    const month = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    try {
      const { done } = await this.api.monthClose(month);
      await this.api.setMonthClose(month, [...new Set([...done, key])]);
    } catch (err: any) {
      box.checked = false;
      this.toast.show(err?.error?.error ?? 'Save failed', 'err');
      return;
    }
    this.toast.show(`Marked done: ${label}`);
    this.tick.update((n) => n + 1);
  }
}
