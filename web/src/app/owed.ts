import { Component, computed, inject, signal } from '@angular/core';
import { athensDay } from '../../../shared/src/month.ts';
import type { OwedStatus } from '../../../shared/src/owed.ts';
import type { Owed as Debt } from '../../../shared/src/types.ts';
import { Api } from './api';
import { currencySymbol, fmt, isoDay, parseMoney } from './format';
import { MoneyInput } from './ui/money-input';
import { Pip } from './ui/pip';
import { live, Refresh } from './ui/refresh';
import { Toast } from './ui/toast';

@Component({
  selector: 'app-owed',
  imports: [MoneyInput, Pip],
  styles: `
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: var(--sp-1) var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--border); }
    .name { overflow-wrap: anywhere; font-weight: 600; }
    .name small { display: block; font-weight: 400; }
    .progress { grid-column: 1 / -1; }
    .form { align-items: flex-end; margin: 0; }
    .form .field { min-width: 0; }
    .form .check { flex-direction: row; align-items: center; gap: var(--sp-2); min-height: 44px; color: var(--text); font-weight: 400; text-transform: none; letter-spacing: 0; }
    .form .check input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0; }
    button { min-width: 44px; min-height: 44px; }
    @media (max-width: 640px) { .form > * { flex: 1 1 100%; } }
  `,
  template: `
    <div class="page-head"><h1>Owed</h1></div>
    @if (data.error()) {
      <p class="err">Could not load what is owed. <button type="button" (click)="data.reload()">Retry</button></p>
    } @else if (!data.hasValue()) {
      <div class="card" role="status" aria-label="Loading"><div class="skeleton" style="height: 12rem"></div></div>
    } @else {
      @if (!data.value()!.length) {
        <div class="card empty"><app-pip scene="no-records" /><strong>Nobody owes anybody</strong><span>Add a debt and repayments are found by name.</span></div>
      }
      @for (s of sides(); track s.side) {
        <section class="card">
          <div class="card-head"><h2>{{ s.title }}</h2><strong class="num">{{ fmt(s.left) }}</strong></div>
          <ul>
            @for (d of s.items; track d.debt.id) {
              <li>
                <span class="name">{{ d.debt.person }}
                  <small class="muted">{{ d.leftCents ? 'of ' + fmt(d.debt.cents) + ', since ' + day(d.debt.since) : 'Settled' }}@if (d.payments.at(-1); as p) { , last payment {{ fmt(p.cents) }} on {{ day(p.day) }} }</small>
                </span>
                <span class="num">{{ fmt(d.leftCents) }}</span>
                <button type="button" class="ghost danger" [disabled]="saving()" [attr.aria-label]="'Delete ' + d.debt.person" (click)="remove(d)">Delete</button>
                <div class="progress"><i [style.width.%]="((d.debt.cents - d.leftCents) / d.debt.cents) * 100"></i></div>
              </li>
            }
          </ul>
        </section>
      }
      <section class="card">
        <h2>Add a debt</h2>
        <form class="form" (submit)="submit($event)">
          <label class="field">Who pays<select name="side"><option value="them">They owe me</option><option value="me">I owe them</option></select></label>
          <label class="field">Name, as your bank writes it<input name="person" autocomplete="off" maxlength="80" required /></label>
          <label class="field">Amount<span class="affix" [attr.data-pre]="currencySymbol()"><input name="amount" appMoney type="text" required /></span></label>
          <label class="field">Since<input name="since" type="date" [attr.value]="today" required /></label>
          <label class="check"><input name="income" type="checkbox" /> Repayments count as income</label>
          <button class="primary" type="submit" [disabled]="saving()">Add</button>
        </form>
        <p class="muted">A repayment is a record with this name, from that day on, no larger than what is left. Unless you tick the box, it is neither income nor spending. Money still owed is not in the forecast.</p>
      </section>
    }
  `,
})
export class Owed {
  private api = inject(Api);
  private toast = inject(Toast);
  private tick = inject(Refresh).tick;
  protected fmt = fmt;
  protected day = isoDay;
  protected currencySymbol = currencySymbol;
  protected today = athensDay();
  protected saving = signal(false);
  protected data = live({ loader: () => this.api.owed() });
  protected sides = computed(() => {
    const all: OwedStatus[] = this.data.hasValue() ? this.data.value()! : [];
    return ([['them', 'Owed to you'], ['me', 'You owe']] as const).flatMap(([side, title]) => {
      // settled ones last
      const items = all.filter((d) => d.debt.side === side).sort((a, b) => Number(!a.leftCents) - Number(!b.leftCents));
      return items.length ? [{ side, title, items, left: items.reduce((sum, d) => sum + d.leftCents, 0) }] : [];
    });
  });

  protected async submit(e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
    const person = field('person').value.trim();
    const cents = parseMoney(field('amount').value);
    if (!person || !cents || cents < 0 || !field('since').value) return this.toast.show('Enter a name, an amount and a day', 'err');
    const debt: Debt = {
      id: crypto.randomUUID(), person, cents, side: field('side').value as Debt['side'], since: field('since').value,
      ...(field('income').checked && { income: true }),
    };
    if (await this.save((owed) => [...owed, debt], 'Debt added')) form.reset();
  }

  protected remove({ debt, payments }: OwedStatus) {
    const what = debt.side === 'them' ? 'income' : 'spending';
    if (payments.length && !debt.income && !confirm(`Delete ${debt.person}? What was already paid back will count as ${what} again.`)) return;
    return this.save((owed) => owed.filter((d) => d.id !== debt.id), 'Debt deleted');
  }

  private async save(change: (owed: Debt[]) => Debt[], saved: string): Promise<boolean> {
    if (this.saving()) return false;
    this.saving.set(true);
    try {
      const config = await this.api.config();
      await this.api.saveConfig({ ...config, owed: change(config.owed ?? []) });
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
