import { Component, computed, inject, input, output } from '@angular/core';
import type { Summary } from '../../../shared/src/summary.ts';
import { athensDay } from '../../../shared/src/month.ts';
import { live } from './ui/refresh';
import { Api } from './api';
import { fmt, groupColor, isoDay, monthLabel } from './format';
import { Roll } from './ui/roll';
import { Story, type StorySlide } from './ui/story';

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

/** Slide figures. `today` is the Athens day; its month is incomplete, so only totals and the podium count it. */
export function storyStats(summary: Summary, income: Record<string, number>, year: number, exclude: string[], today: string) {
  const running = today.slice(0, 7);
  const monthsOf = (y: number) => {
    const out: Record<string, Record<string, number>> = {};
    for (const [month, groups] of Object.entries(summary)) {
      const kept = Object.entries(groups).filter(([g]) => !exclude.includes(g));
      if (month.startsWith(`${y}-`) && kept.length) out[month] = Object.fromEntries(kept.map(([g, c]) => [g, c.cents]));
    }
    return out;
  };
  const cur = monthsOf(year);
  const prev = monthsOf(year - 1);
  const months = Object.keys(cur).sort();
  const complete = months.filter((m) => m < running);
  const byGroup = (ms: (Record<string, number> | undefined)[]) => {
    const out: Record<string, number> = {};
    for (const m of ms) for (const [g, c] of Object.entries(m ?? {})) out[g] = (out[g] ?? 0) + c;
    return out;
  };
  const total = sum(byGroup(Object.values(cur)));
  const top = Object.entries(byGroup(Object.values(cur))).filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([group, cents]) => ({ group, cents }));
  const ranked = complete.map((month) => ({ month, cents: sum(cur[month]!) })).sort((a, b) => a.cents - b.cents);

  const before = (m: string) => `${year - 1}${m.slice(4)}`;
  const same = complete.filter((m) => prev[before(m)]);
  const now = byGroup(same.map((m) => cur[m]));
  const then = byGroup(same.map((m) => prev[before(m)]));
  const biggest = Object.keys({ ...now, ...then })
    .map((group) => ({ group, cents: now[group] ?? 0, prevCents: then[group] ?? 0 }))
    .sort((a, b) => Math.abs(b.cents - b.prevCents) - Math.abs(a.cents - a.prevCents))[0];
  let range = '';
  if (same.length) {
    const [first, last] = [same[0]!, same[same.length - 1]!];
    const name = (m: string) => monthLabel(m).split(' ')[0];
    if (+last.slice(5) - +first.slice(5) + 1 !== same.length) range = `${same.length} months both years have`;
    else range = first === last ? name(first) : `${name(first)} to ${name(last)}`;
  }

  const earning = [...new Set([...complete, ...Object.keys(income).filter((m) => m.startsWith(`${year}-`) && m < running)])];
  const earned = earning.reduce((s, m) => s + (income[m] ?? 0), 0);
  const spent = complete.reduce((s, m) => s + sum(cur[m]!), 0);

  return {
    running: running.startsWith(`${year}-`),
    total,
    average: months.length ? Math.round(total / months.length) : null,
    top,
    low: ranked.length > 1 ? ranked[0]! : null,
    high: ranked.length > 1 ? ranked[ranked.length - 1]! : null,
    change: biggest && biggest.cents !== biggest.prevCents ? { ...biggest, range } : null,
    savedPct: earned > 0 ? Math.round(((earned - spent) / earned) * 100) : null,
  };
}

type Slide = StorySlide & { id: 'title' | 'total' | 'top' | 'place' | 'quiet' | 'big' | 'months' | 'change' | 'saved' | 'end' };

@Component({
  selector: 'app-year-story',
  imports: [Roll, Story],
  styles: `
    .podium { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: end; gap: var(--sp-2); width: 100%; max-width: 30rem; }
    .podium > div { display: flex; flex-direction: column; gap: var(--sp-1); font-weight: 700; font-size: var(--fs-sm); overflow-wrap: anywhere; }
    .podium i { display: block; border: 3px solid var(--text); border-bottom-width: 6px; box-shadow: inset 6px 6px 0 rgb(255 255 255 / 0.28), inset -6px 0 0 rgb(0 0 0 / 0.2); font: 600 2rem/2.5rem var(--font-display); font-style: normal; color: #fff; text-shadow: 2px 2px 0 #000; }
    .name { min-height: 3em; }
    .big.long { font-size: clamp(1.75rem, 9vw, 4rem); }
    .buys { width: 100%; max-width: 26rem; margin: 0; padding: 0; list-style: none; text-align: left; font-weight: 700; }
    .buys li { display: flex; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-2) 0; border-top: 2px solid var(--text); }
    .buys span:first-child { min-width: 0; overflow-wrap: anywhere; }
  `,
  template: `
    <app-story label="Year story" [slides]="slides()" [failed]="!!data.error()" (closed)="closed.emit()">
      <ng-template let-slide let-active="active">
        @if (stats(); as s) {
          @switch (slide.id) {
            @case ('title') {
              <div class="big">Your {{ year() }}</div>
              @if (s.running) { <h2>so far</h2> }
            }
            @case ('total') {
              <h2>You spent</h2>
              <div class="big num">@if (active) { <app-roll [cents]="s.total" /> } @else { <span class="hide">{{ fmt(s.total) }}</span> }</div>
              <p>About {{ fmt(s.average!) }} a month</p>
            }
            @case ('top') {
              <h2>Where most of it went</h2>
              <div class="podium">
                @for (p of podium(); track p.group) {
                  <div>
                    <span>{{ fmt(p.cents) }}</span>
                    <i [style.background-color]="color(p.group)" [style.height.rem]="10 - p.rank * 2.5">{{ p.rank }}</i>
                    <span class="name">{{ p.group }}</span>
                  </div>
                }
              </div>
            }
            @case ('place') {
              @let p = extra()!.favourite!;
              <h2>Your favourite place</h2>
              <div class="big long">{{ p.name }}</div>
              <p>{{ p.count }} payments, {{ fmt(p.cents) }} in all</p>
            }
            @case ('quiet') {
              @let q = extra()!.quiet!;
              <h2>You spent nothing on</h2>
              <div class="big num">{{ q.days }} {{ q.days === 1 ? 'day' : 'days' }}</div>
              @if (q.longest > 1) { <p>The longest run was {{ q.longest }} days, until {{ day(q.until) }}</p> }
            }
            @case ('big') {
              @let b = extra()!.big!;
              <h2>{{ b.count === 1 ? 'One big purchase' : b.count + ' big purchases' }}</h2>
              <div class="big num">{{ fmt(b.cents) }}</div>
              <ul class="buys">
                @for (x of b.top; track $index) { <li><span>{{ x.name }}</span><span>{{ fmt(x.cents) }}</span></li> }
              </ul>
              @if (b.count > b.top.length) { <p>These are the {{ b.top.length }} biggest</p> }
            }
            @case ('months') {
              <h2>Lowest month</h2>
              <div><div class="big num">{{ fmt(s.low!.cents) }}</div><p>{{ month(s.low!.month) }}</p></div>
              <h2>Highest month</h2>
              <div><div class="big num">{{ fmt(s.high!.cents) }}</div><p>{{ month(s.high!.month) }}</p></div>
            }
            @case ('change') {
              @let c = s.change!;
              <h2>Biggest change: {{ c.group }}</h2>
              <div class="big num">{{ fmt(abs(c.cents - c.prevCents)) }}</div>
              <p>{{ c.cents > c.prevCents ? 'more' : 'less' }} than in {{ year() - 1 }}, comparing {{ c.range }}</p>
            }
            @case ('saved') {
              <h2>{{ s.savedPct! < 0 ? 'Spending passed income by' : 'Income left unspent' }}</h2>
              <div class="big num">{{ abs(s.savedPct!) }}%</div>
              <p>across complete months</p>
            }
            @case ('end') {
              <div class="big">{{ s.running ? 'To be continued' : 'That was ' + year() }}</div>
              <p>{{ s.running ? 'The year is still being written.' : 'See you next year.' }}</p>
            }
          }
        }
      </ng-template>
    </app-story>
  `,
})
export class YearStory {
  year = input.required<number>();
  closed = output<void>();
  protected fmt = fmt;
  protected color = groupColor;
  protected month = monthLabel;
  protected day = isoDay;
  protected abs = Math.abs;
  private api = inject(Api);
  protected data = live({ loader: () => Promise.all([this.api.summary(), this.api.meta()]) });

  /** Extra slides; the story plays without them when they fail to load. */
  private more = live({ loader: () => this.api.highlights(this.year()).catch(() => null) });
  protected extra = computed(() => (this.more.hasValue() ? this.more.value() : null));

  protected stats = computed(() => {
    if (!this.data.hasValue()) return null;
    const [s, meta] = this.data.value();
    return storyStats(s.spend, s.income, this.year(), ['Income', ...meta.excludedGroups], athensDay());
  });
  protected slides = computed<Slide[]>(() => {
    const s = this.stats();
    // both first: a slide that arrives late would shift the one being read
    if (!s || this.more.isLoading()) return [];
    const x = this.extra();
    const all: (Slide | false)[] = [
      { id: 'title', hue: 3, mood: 'happy' },
      s.average !== null && { id: 'total', hue: 1, mood: 'calm' },
      !!s.top.length && { id: 'top', hue: 5, mood: 'happy', scale: 4 },
      !!x?.favourite && { id: 'place', hue: 6, mood: 'happy' },
      !!x?.quiet && { id: 'quiet', hue: 3, mood: 'calm' },
      !!x?.big && { id: 'big', hue: 2, mood: 'calm', scale: 4 },
      !!s.low && { id: 'months', hue: 7, mood: 'calm', scale: 4 },
      !!s.change && { id: 'change', hue: 2, mood: s.change.cents > s.change.prevCents ? 'worried' : 'happy' },
      s.savedPct !== null && { id: 'saved', hue: 8, mood: s.savedPct < 0 ? 'worried' : 'happy' },
      { id: 'end', hue: 4, mood: 'happy' },
    ];
    return all.filter((x): x is Slide => !!x);
  });
  /** Second, first, third, as on a podium. */
  protected podium = computed(() => {
    const ranked = (this.stats()?.top ?? []).map((t, i) => ({ ...t, rank: i + 1 }));
    return [ranked[1], ranked[0], ranked[2]].filter((t) => !!t);
  });
}
