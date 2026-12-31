import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { allocation } from '../../../shared/src/budget.ts';
import { applyPlan, autoplan, recentMonths, type PlanData } from '../../../shared/src/autoplan.ts';
import { athensDay } from '../../../shared/src/month.ts';
import type { Config } from '../../../shared/src/types.ts';
import { Api } from './api';
import { fmt } from './format';
import { Refresh } from './ui/refresh';
import { Toast } from './ui/toast';

/** `<app-autopilot [cfg]="c" [data]="d" />`: once a month, a plan from recent months that fits the pay. */
@Component({
  selector: 'app-autopilot',
  imports: [RouterLink],
  styles: `
    ul { list-style: none; margin: 0 0 var(--sp-3); padding: 0; }
    li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--border); }
    li small { grid-column: 1 / -1; }
    .name { overflow-wrap: anywhere; font-weight: 600; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
    button { min-height: 44px; }
    .done { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-2) var(--sp-3); }
  `,
  template: `
    @if (plan(); as p) {
      <section class="card">
        <h2>Autopilot: your plan for this month</h2>
        <p>Made from your last three months. It always fits your pay.</p>
        <ul>
          @for (r of rows(); track r.name) {
            <li>
              <span class="name">{{ r.name }}</span>
              <span class="num"><span class="muted">{{ fmt(r.from) }} to</span>&ngsp;<strong>{{ fmt(r.to) }}</strong></span>
              <small class="muted">{{ r.why }}</small>
            </li>
          }
        </ul>
        @if (p.gap > 0) {
          <p class="err gap">A usual month costs about {{ fmt(p.gap) }} more than your pay, counting big purchases. Extra income or savings cover that today.</p>
        }
        <div class="actions">
          <button type="button" class="primary" [disabled]="saving()" (click)="accept()">Use this plan</button>
          <button type="button" class="ghost" [disabled]="saving()" (click)="skip()">Not this month</button>
          <a class="ghost" role="button" routerLink="/budget">Edit by hand</a>
        </div>
      </section>
    } @else if (undoable()) {
      <section class="card done">
        <span>Autopilot set this month's plan.</span>
        <button type="button" class="ghost" [disabled]="saving()" (click)="undo()">Undo</button>
      </section>
    }
  `,
})
export class Autopilot {
  cfg = input.required<Config>();
  data = input.required<PlanData>();
  private api = inject(Api);
  private toast = inject(Toast);
  private tick = inject(Refresh).tick;
  protected fmt = fmt;
  protected saving = signal(false);

  private get month(): string {
    return athensDay().slice(0, 7);
  }
  private handled = computed(() => this.cfg().autoplan?.month === this.month);
  protected undoable = computed(() => this.handled() && !!this.cfg().autoplan!.before);
  protected plan = computed(() => (this.handled() ? null : autoplan(this.cfg(), recentMonths(this.cfg(), this.data(), athensDay()))));

  // a second tap before the page has reloaded must not replace the plan that Undo brings back
  private once = (c: Config, change: (c: Config) => Config): Config => (c.autoplan?.month === this.month ? c : change(c));

  protected rows = computed(() => {
    const p = this.plan()!;
    const c = this.cfg();
    const { funPerMonth, goals } = c.allocation;
    const step = (from: number, to: number) => (to > from ? 'A little below what you usually spend' : 'All that is left after core costs and savings');
    const limit = (from: number, to: number) => (to > from ? 'A step down from what you usually spend' : 'Its share of a smaller Fun');
    return [
      ...c.coreExpenses.filter((l) => l.key in p.core).map((l) => ({ name: l.label, from: l.plan, to: p.core[l.key]!, why: 'What it has cost lately' })),
      { name: 'Fun', from: funPerMonth, to: p.fun, why: p.fun < Math.floor(p.usualFun * 0.9 / 500) * 500 ? `You usually spend ${fmt(p.usualFun)}; this is what your pay leaves` : step(funPerMonth, p.fun) },
      { name: 'Sinking fund', from: goals.sinking.perMonth, to: p.sinking, why: p.sinking < p.sinkingNeed ? `Big purchases average ${fmt(p.sinkingNeed)} a month; this is what fits` : 'Covers your usual big purchases' },
      { name: 'Investing', from: allocation(c).investing, to: p.investing, why: p.investing < allocation(c).investing ? 'Gives up room for the lines above' : 'What is left' },
      { name: 'Takeout limit', from: c.caps.takeoutPerMonth, to: p.takeout, why: limit(c.caps.takeoutPerMonth, p.takeout) },
      { name: 'Kiosk limit', from: c.caps.kioskPerMonth, to: p.kiosk, why: limit(c.caps.kioskPerMonth, p.kiosk) },
    ].filter((r) => r.from !== r.to);
  });

  protected accept(): Promise<void> {
    const p = this.plan()!;
    return this.save((now) => this.once(now, (c) => {
      const before = {
        core: Object.fromEntries(c.coreExpenses.filter((l) => l.key in p.core).map((l) => [l.key, l.plan])),
        fun: c.allocation.funPerMonth, sinking: c.allocation.goals.sinking.perMonth, takeout: c.caps.takeoutPerMonth, kiosk: c.caps.kioskPerMonth,
      };
      return { ...applyPlan(c, p), autoplan: { month: this.month, before } };
    }), 'Plan updated');
  }
  protected skip = () => this.save((now) => this.once(now, (c) => ({ ...c, autoplan: { month: this.month, before: null } })), 'Autopilot will ask again next month');
  protected undo = () => this.save((c) => ({ ...applyPlan(c, c.autoplan!.before!), autoplan: { month: this.month, before: null } }), 'Your old plan is back');

  private async save(change: (c: Config) => Config, saved: string): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.saveConfig(change(await this.api.config()));
      this.toast.show(saved);
      this.tick.update((n) => n + 1);
    } catch (e: any) {
      this.toast.show(e?.error?.error ?? 'Save failed', 'err');
    } finally {
      this.saving.set(false);
    }
  }
}
