import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstMonday } from '../../../shared/src/challenge.ts';
import { athensDay } from '../../../shared/src/month.ts';
import { daysBetween } from '../../../shared/src/recurring.ts';
import type { Config } from '../../../shared/src/types.ts';
import { Api } from './api';
import { fmt, isoDay } from './format';
import { live, Refresh } from './ui/refresh';
import { Toast } from './ui/toast';

/**
 * `<app-challenge />` shows the running weekly challenge, if any.
 * `<app-challenge [group]="g" />` shows it only for that group, and offers to start one there.
 */
@Component({
  selector: 'app-challenge',
  imports: [RouterLink],
  styles: `
    .weeks { display: flex; flex-wrap: wrap; gap: var(--sp-1); margin: var(--sp-2) 0; padding: 0; list-style: none; }
    .weeks li { min-width: 2.25rem; padding: var(--sp-1) var(--sp-2); border: 1px solid var(--border); text-align: center; font-size: var(--fs-sm); }
    .weeks .won { background: var(--accent-soft); border-color: var(--accent); }
    /* title and link share a line on the phone too */
    .card-head { flex-wrap: nowrap; margin-bottom: var(--sp-1); }
    .card-head h2 { flex: 1 1 auto; }
    .card-head a { flex: none; display: inline-flex; align-items: center; min-height: 44px; }
    p { margin: 0 0 var(--sp-1); }
    .big { font-size: var(--fs-lg); font-weight: 700; margin: 0; }
    .offer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-2) var(--sp-3); }
    button { min-height: 44px; }
  `,
  template: `
    @if (shown(); as c) {
      <section class="card">
        <div class="card-head"><h2>{{ c.group }} challenge</h2>@if (!group()) { <a [routerLink]="['/analysis', c.group]">Details →</a> }</div>
        @if (week(); as w) {
          <p class="big">{{ w.count }} of at most {{ w.target }} this week</p>
          <p [class.err]="w.won === false">{{ w.won === false ? 'Over for this week. A new one starts on Monday.' : w.count === w.target ? 'That was the last one. ' + left() : 'One fewer than usual. ' + left() }}</p>
          @if (past().length) {
            @if (group()) { <ul class="weeks" aria-label="Last weeks">
              @for (p of past(); track p.from) {
                <li [class.won]="p.won" [attr.aria-label]="'Week of ' + day(p.from) + ': ' + p.count + ' of ' + p.target + (p.won ? ', won' : ', missed')">{{ p.won ? '✓' : '✗' }} {{ p.count }}/{{ p.target }}</li>
              }
            </ul> }
            <p class="muted">{{ c.wins }} won, {{ c.streak }} in a row. Won weeks cost {{ fmt(c.savedCents) }} less than usual.</p>
          }
        } @else {
          <p>Starts on {{ day(c.since) }}: one payment fewer than your usual week.</p>
        }
        @if (group()) { <button type="button" class="ghost" [disabled]="saving()" (click)="stop()">Stop the challenge</button> }
      </section>
    } @else if (offered()) {
      <section class="card offer">
        <span>Weekly challenge: one {{ group() }} payment fewer than usual, week by week.</span>
        <button type="button" [disabled]="saving()" (click)="start()">Start on Monday</button>
      </section>
    }
  `,
})
export class Challenge {
  group = input<string>();
  private api = inject(Api);
  private toast = inject(Toast);
  private tick = inject(Refresh).tick;
  protected fmt = fmt;
  protected day = isoDay;
  protected saving = signal(false);
  // secondary information: while loading or after an error there is simply no card
  private data = live({ loader: () => this.api.challenge() });
  private cfg = live({ loader: () => this.api.shownConfig() });

  protected shown = computed(() => {
    const c = this.data.hasValue() ? this.data.value() : null;
    return c && (!this.group() || c.group === this.group()) ? c : null;
  });
  protected offered = computed(() =>
    !!this.group() && this.data.hasValue() && !this.data.value() && this.cfg.hasValue() && this.cfg.value()!.allocation.funGroups.includes(this.group()!));
  protected week = computed(() => this.shown()!.weeks.at(-1));
  protected past = computed(() => this.shown()!.weeks.slice(0, -1).slice(-8));
  protected left = computed(() => {
    const days = 7 - daysBetween(this.week()!.from, athensDay());
    return days === 1 ? 'Last day.' : `${days} days left.`;
  });

  protected start = () => this.save((c) => ({ ...c, challenge: { group: this.group()!, since: firstMonday(athensDay()) } }), 'Challenge set');
  protected stop = () => this.save(({ challenge: _, ...c }) => c, 'Challenge stopped');

  private async save(change: (c: Config) => Config, saved: string): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.saveConfig(change(await this.api.config()));
      this.tick.update((n) => n + 1);
      this.toast.show(saved);
    } catch (e: any) {
      this.toast.show(e?.error?.error ?? 'Save failed', 'err');
    } finally {
      this.saving.set(false);
    }
  }
}
