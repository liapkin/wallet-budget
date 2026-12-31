import { Component, computed, inject, input, output } from '@angular/core';
import { isSpend } from '../../../shared/src/analysis.ts';
import { funGroups, monthStatus, monthVerdict, plannedGroups, type Level, type Linked } from '../../../shared/src/budget.ts';
import { athensDay } from '../../../shared/src/month.ts';
import type { Summary } from '../../../shared/src/summary.ts';
import type { Config } from '../../../shared/src/types.ts';
import { live } from './ui/refresh';
import { Api, type MonthClose, type Row } from './api';
import { addMonths, fmt, groupColor, monthLabel } from './format';
import { Story, type StorySlide } from './ui/story';

type RecapInput = {
  cfg: Config;
  month: string;
  spend: Summary;
  typed: Record<string, number>;
  linked?: Linked;
  received?: number;
  big?: Record<string, number>;
  records: Row[];
  close: MonthClose | null;
  /** Athens day. */
  today: string;
};

/** Slide figures for a complete month; a null or empty figure means its slide is skipped. */
export function recapStats({ cfg, month, spend, typed, linked, received, big, records, close, today }: RecapInput) {
  const cells = (m: string) => Object.fromEntries(Object.entries(spend[m] ?? {}).map(([g, c]) => [g, c.cents]));
  const cur = cells(month);
  const st = monthStatus(cfg, cur, typed, linked, received, big);
  // a complete month, so nothing is reserved or projected; the same verdict as the Month screen
  const { level, total, budget } = monthVerdict(cfg, st, { day: 0, total: 0, current: false });
  const hasData = !!Object.keys(cur).length || !!Object.keys(typed).length;
  const plan = hasData && (total || budget) ? { spend: total, budget, extra: st.extra } : null;

  const from = cfg.wallet.completeFrom ?? '';
  const prior = [1, 2, 3].map((i) => addMonths(month, -i)).filter((m) => m >= from && spend[m]).map(cells);
  const skip = new Set([...cfg.wallet.excludedGroups, 'Income']);
  const changes = month >= from && spend[month] && prior.length
    ? Object.keys(Object.assign({}, cur, ...prior) as Record<string, number>)
        .filter((g) => !skip.has(g))
        .map((group) => {
          const avgCents = Math.round(prior.reduce((s, m) => s + (m[group] ?? 0), 0) / prior.length);
          return { group, diff: (cur[group] ?? 0) - avgCents };
        })
        .filter((c) => c.diff)
        .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
        .slice(0, 3)
    : [];

  const planned = plannedGroups(cfg);
  const fun = funGroups(cfg, typed, linked);
  const top = records
    .filter((r) => r.amountCents < 0 && !r.coreKey && isSpend(r, cfg) && (!planned.has(r.grp) || fun.includes(r.grp)))
    .sort((a, b) => a.amountCents - b.amountCents)[0];
  const largest = top ? { label: top.note || top.category, cents: -top.amountCents, day: Number(athensDay(top.dateUtc).slice(8)) } : null;

  // transfers come from today's balances, so they only describe the month that just ended
  const due = month === addMonths(today.slice(0, 7), -1) ? (close?.transfers ?? []).filter((t) => t.cents > 0) : [];
  const transfers = due.map((t) => ({ key: t.key, label: t.label, cents: t.cents, optional: !!t.optional, done: close!.done.includes(t.key) }));

  return { level, plan, changes, largest, transfers, within: level !== 'over' && level !== 'deficit' };
}

type Slide = StorySlide & { id: 'title' | 'plan' | 'changes' | 'largest' | 'transfers' | 'end' };

@Component({
  selector: 'app-month-story',
  imports: [Story],
  styles: `
    ul { list-style: none; margin: 0; padding: var(--sp-2) var(--sp-4); width: 100%; max-width: 30rem; background: var(--surface); border: 2px solid var(--text); }
    li { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--sp-1) var(--sp-3); padding: var(--sp-2) 0; font-weight: 700; text-align: left; overflow-wrap: anywhere; }
    li .dot { margin-right: var(--sp-2); }
    .less { color: var(--good); }
    .more { color: var(--bad); }
  `,
  template: `
    <app-story label="Month recap" [slides]="slides()" [failed]="!!data.error()" (closed)="closed.emit()">
      <ng-template let-slide>
        @if (stats(); as s) {
          @switch (slide.id) {
            @case ('title') {
              <div class="big">{{ label(month()) }}</div>
              <p>{{ title[s.level] }}</p>
            }
            @case ('plan') {
              <h2>You spent</h2>
              <div class="big num">{{ fmt(s.plan!.spend) }}</div>
              <p>of {{ fmt(s.plan!.budget) }} {{ s.plan!.extra ? 'with your extra income' : 'planned' }}</p>
              <p>{{ fmt(abs(s.plan!.budget - s.plan!.spend)) }} {{ s.plan!.spend > s.plan!.budget ? 'over' : 'under' }} {{ s.plan!.extra ? 'budget' : 'plan' }}</p>
            }
            @case ('changes') {
              <h2>What changed</h2>
              <ul>
                @for (c of s.changes; track c.group) {
                  <li>
                    <span><span class="dot" [style.--dot]="color(c.group)"></span>{{ c.group }}</span>
                    <span [class]="c.diff > 0 ? 'more' : 'less'">{{ fmt(abs(c.diff)) }} {{ c.diff > 0 ? 'more' : 'less' }}</span>
                  </li>
                }
              </ul>
              <p>compared with the months just before</p>
            }
            @case ('largest') {
              <h2>Biggest single spend</h2>
              <div class="big num">{{ fmt(s.largest!.cents) }}</div>
              <p>{{ s.largest!.label }}</p>
              <p>on {{ s.largest!.day }} {{ label(month()) }}</p>
            }
            @case ('transfers') {
              <h2>{{ allDone() ? 'All transfers done' : 'Transfers to make' }}</h2>
              <ul>
                @for (t of s.transfers; track t.key) {
                  <li><span>{{ t.label }}</span><span>{{ fmt(t.cents) }} {{ t.done ? 'done' : t.optional ? 'optional' : 'to do' }}</span></li>
                }
              </ul>
            }
            @case ('end') {
              <div class="big">That was {{ label(month()) }}</div>
              <p>{{ s.within ? 'Nicely done. On to the next one.' : 'A new month is a fresh start.' }}</p>
            }
          }
        }
      </ng-template>
    </app-story>
  `,
})
export class MonthStory {
  /** A complete month, 'YYYY-MM'. */
  month = input.required<string>();
  closed = output<void>();
  protected fmt = fmt;
  protected color = groupColor;
  protected label = monthLabel;
  protected abs = Math.abs;
  // heading needs a running month, so a recap never has it
  protected title: Record<Level, string> = {
    within: 'You stayed within budget.',
    funOver: 'Within budget, but fun money went over.',
    heading: 'You stayed within budget.',
    over: 'You went over budget.',
    deficit: 'You spent more than you earned.',
    none: 'No budget was planned.',
  };
  private api = inject(Api);
  protected data = live({
    params: () => this.month(),
    loader: ({ params: month }) => {
      const justEnded = month === addMonths(athensDay().slice(0, 7), -1);
      return Promise.all([
        this.api.config(), this.api.summary(), this.api.actuals(), this.api.records({ month }),
        justEnded ? this.api.monthClose(month) : null,
      ]);
    },
  });

  protected stats = computed(() => {
    if (!this.data.hasValue()) return null;
    const [cfg, summary, actuals, records, close] = this.data.value();
    const month = this.month();
    return recapStats({ cfg, month, spend: summary.spend, typed: actuals[month] ?? {}, linked: summary.linked?.[month], received: summary.income[month], big: summary.big?.[month], records, close, today: athensDay() });
  });
  protected allDone = computed(() => !!this.stats()?.transfers.every((t) => t.done || t.optional));
  protected slides = computed<Slide[]>(() => {
    const s = this.stats();
    if (!s) return [];
    const mood = (ok: boolean) => (ok ? 'happy' : 'worried');
    const judged = s.level === 'none' || s.level === 'funOver' ? 'calm' : mood(s.within);
    const all: (Slide | false)[] = [
      { id: 'title', hue: 3, mood: judged },
      !!s.plan && { id: 'plan', hue: 1, mood: judged },
      !!s.changes.length && { id: 'changes', hue: 2, mood: mood(s.changes[0]!.diff < 0), scale: 4 },
      !!s.largest && { id: 'largest', hue: 5, mood: 'calm' },
      !!s.transfers.length && { id: 'transfers', hue: 7, mood: this.allDone() ? 'happy' : 'calm', scale: 4 },
      { id: 'end', hue: 4, mood: judged },
    ];
    return all.filter((x): x is Slide => !!x);
  });
}
