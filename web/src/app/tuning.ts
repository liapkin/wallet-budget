import { Component, computed, inject, input, output } from '@angular/core';
import { allocation, coreActuals, funGroups, monthStatus } from '../../../shared/src/budget.ts';
import { athensDay } from '../../../shared/src/month.ts';
import { median } from '../../../shared/src/recurring.ts';
import { suggestPlan } from '../../../shared/src/tuning.ts';
import type { Config } from '../../../shared/src/types.ts';
import { live } from './ui/refresh';
import { Api } from './api';
import { fmt } from './format';

type Suggestion = { key: string; name: string; plan: number; usual: number; next: number; set: (c: Config) => void; without?: number };

/** `<app-tuning [draft]="c" (apply)="edit($event)" />`: plans that recent months disagree with. */
@Component({
  selector: 'app-tuning',
  styles: `
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-2) var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--border); }
    .what { flex: 1 1 9rem; min-width: 0; overflow-wrap: anywhere; }
    .what span { display: block; font-size: var(--fs-sm); }
    button { min-height: 44px; }
  `,
  template: `
    @if (rows().length) {
      <section class="card">
        <h2>Tune your plan</h2>
        <p>Taking all of these leaves {{ fmt(total().investing) }} a month for investing, {{ total().change }}.</p>
        <ul>
          @for (r of rows(); track r.key) {
            <li>
              <div class="what"><strong>{{ r.name }}</strong><span class="muted">Plan {{ fmt(r.plan) }}, you usually spend {{ fmt(r.usual) }}@if (r.without) { , leaving out {{ fmt(r.without) }} of single buys of {{ fmt(10000) }} or more in 3 months }</span></div>
              <button type="button" [attr.aria-label]="'Use ' + fmt(r.next) + ' for ' + r.name" (click)="apply.emit(r.set)">Use {{ fmt(r.next) }}</button>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class Tuning {
  private api = inject(Api);
  draft = input.required<Config>();
  apply = output<(c: Config) => void>();
  protected fmt = fmt;

  // secondary information: while loading or after an error there is simply no card
  private data = live({ loader: () => Promise.all([this.api.summary(), this.api.actuals()]) });

  protected rows = computed<Suggestion[]>(() => {
    if (!this.data.hasValue()) return [];
    const [{ spend, linked, big }, typed] = this.data.value()!;
    const cfg = this.draft();
    const now = athensDay().slice(0, 7);
    const months = Object.keys(spend).filter((m) => m < now && m >= (cfg.wallet.completeFrom ?? '')).sort().slice(-3) // older months lag behind changed habits
      .map((m) => {
        const groups = Object.fromEntries(Object.entries(spend[m]!).map(([g, c]) => [g, c.cents]));
        const own = typed[m] ?? {};
        const links = linked?.[m];
        return { groups, core: coreActuals(cfg, groups, own, links), fun: monthStatus(cfg, groups, own, links).fun, big: funGroups(cfg, own, links).reduce((s, g) => s + (big?.[m]?.[g] ?? 0), 0) };
      });
    const row = (key: string, name: string, plan: number, actuals: number[], set: (c: Config, cents: number) => void): Suggestion[] => {
      const next = suggestPlan(plan, actuals);
      return next === null ? [] : [{ key, name, plan, usual: Math.round(median(actuals)), next, set: (c) => set(c, next) }];
    };
    return [
      ...cfg.coreExpenses.filter((l) => l.inPlan !== false).flatMap((l) => row(
        'core:' + l.key, l.label, l.plan,
        months.flatMap((m) => m.core.filter((a) => a.key === l.key && !a.assumed && a.actual !== null).map((a) => a.actual!)),
        (c, v) => (c.coreExpenses.find((x) => x.key === l.key)!.plan = v),
      ).filter((r) => r.next > r.plan)), // costs paid in cash may have no record, so records never prove a plan too high
      ...row('fun', 'Fun', cfg.allocation.funPerMonth, months.map((m) => m.fun - m.big), (c, v) => (c.allocation.funPerMonth = v))
        .map((r) => ({ ...r, without: months.reduce((s, m) => s + m.big, 0) })),
      ...row('takeout', 'Takeout cap', cfg.caps.takeoutPerMonth, months.map((m) => m.groups['Takeout'] ?? 0), (c, v) => (c.caps.takeoutPerMonth = v)),
      ...row('kiosk', 'Kiosk cap', cfg.caps.kioskPerMonth, months.map((m) => m.groups['Kiosk'] ?? 0), (c, v) => (c.caps.kioskPerMonth = v)),
    ];
  });

  protected total = computed(() => {
    const all = structuredClone(this.draft());
    for (const r of this.rows()) r.set(all);
    const investing = allocation(all).investing;
    const diff = investing - allocation(this.draft()).investing;
    return { investing, change: diff ? `${fmt(Math.abs(diff))} ${diff < 0 ? 'less' : 'more'} than now` : 'the same as now' };
  });
}
