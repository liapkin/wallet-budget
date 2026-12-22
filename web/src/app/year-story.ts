import { Component, ElementRef, afterNextRender, computed, effect, inject, input, output, resource, signal, viewChild, viewChildren } from '@angular/core';
import type { Summary } from '../../../shared/src/summary.ts';
import { athensDay } from '../../../shared/src/month.ts';
import { Api } from './api';
import { fmt, groupColor, monthLabel } from './format';
import { burst } from './ui/burst';
import { Icon } from './ui/icons';
import { PipLive, type PipMood } from './ui/pip';
import { Roll } from './ui/roll';
import { reducedMotion } from './ui/viewport';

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

type Slide = { id: 'title' | 'total' | 'top' | 'months' | 'change' | 'saved' | 'end'; hue: number; mood: PipMood };

@Component({
  selector: 'app-year-story',
  imports: [Icon, PipLive, Roll],
  styles: `
    dialog { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; border-radius: 0; overflow: hidden; background: var(--surface); }
    dialog::before { display: none; }
    .track { display: flex; height: 100%; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory; scrollbar-width: none; overscroll-behavior: contain; }
    .slide { flex: 0 0 100%; scroll-snap-align: start; scroll-snap-stop: always; overflow-y: auto; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 5rem var(--sp-4); background: color-mix(in oklab, var(--hue) 34%, var(--surface)); }
    .in { margin: auto 0; display: flex; flex-direction: column; align-items: center; gap: var(--sp-4); width: 100%; max-width: 40rem; }
    h2, .big { font-family: var(--font-display); font-weight: 600; line-height: 1.05; margin: 0; }
    h2 { font-size: clamp(1.75rem, 6vw, 2.5rem); }
    .big { font-size: clamp(2.75rem, 13vw, 6rem); overflow-wrap: anywhere; }
    /* the display face draws 5 like S, so figures use the mono */
    .num { font-family: var(--font); font-weight: 700; font-size: clamp(2.5rem, 12vw, 5.5rem); }
    p { margin: 0; font-size: var(--fs-lg); font-weight: 700; }
    .hide { visibility: hidden; }
    .podium { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: end; gap: var(--sp-2); width: 100%; max-width: 30rem; }
    .podium > div { display: flex; flex-direction: column; gap: var(--sp-1); font-weight: 700; font-size: var(--fs-sm); overflow-wrap: anywhere; }
    .podium i { display: block; border: 3px solid var(--text); border-bottom-width: 6px; box-shadow: inset 6px 6px 0 rgb(255 255 255 / 0.28), inset -6px 0 0 rgb(0 0 0 / 0.2); font: 600 2rem/2.5rem var(--font-display); font-style: normal; color: #fff; text-shadow: 2px 2px 0 #000; }
    .name { min-height: 3em; }
    .hud { position: absolute; left: 0; right: 0; display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) var(--sp-4); }
    .head { top: env(safe-area-inset-top); }
    .foot { bottom: env(safe-area-inset-bottom); justify-content: space-between; }
    .segs { flex: 1; display: flex; gap: 4px; }
    .segs i { flex: 1; height: 6px; background: color-mix(in oklab, var(--text) 25%, transparent); }
    .segs i.done { background: var(--text); }
    button.nav { min-width: 44px; min-height: 44px; display: inline-grid; place-items: center; background: var(--surface); color: var(--text); border: 2px solid var(--text); }
    button.nav[aria-disabled='true'] { visibility: hidden; }
    .wait { margin: auto; }
  `,
  template: `
    <dialog #dialog aria-label="Year story" (close)="closed.emit()" (keydown)="key($event)">
      <div class="track" #track (scroll)="scrolled()" (pointerdown)="target = null" (touchstart)="target = null" (wheel)="target = null">
        @if (stats(); as s) {
          @for (slide of slides(); track slide.id; let i = $index) {
            <section class="slide" [style.--hue]="'var(--c' + slide.hue + ')'" [inert]="i !== index()" [attr.aria-label]="'Slide ' + (i + 1) + ' of ' + slides().length">
              <div class="in">
                <app-pip-live [mood]="slide.mood" [scale]="slide.id === 'top' || slide.id === 'months' ? 4 : 6" />
                @switch (slide.id) {
                  @case ('title') {
                    <div class="big">Your {{ year() }}</div>
                    @if (s.running) { <h2>so far</h2> }
                  }
                  @case ('total') {
                    <h2>You spent</h2>
                    <div class="big num">@if (i === index()) { <app-roll [cents]="s.total" /> } @else { <span class="hide">{{ fmt(s.total) }}</span> }</div>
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
              </div>
            </section>
          }
        } @else {
          <div class="wait">
            @if (data.error()) { <p class="err">Failed to load the story.</p> } @else { <app-pip-live mood="calm" [scale]="5" /> }
          </div>
        }
      </div>
      <div class="hud head">
        <div class="segs" aria-hidden="true">@for (slide of slides(); track slide.id; let i = $index) { <i [class.done]="i <= index()"></i> }</div>
        <button class="nav" type="button" aria-label="Close" (click)="close()"><app-icon name="x" /></button>
      </div>
      <div class="hud foot">
        <button class="nav" type="button" aria-label="Previous slide" [attr.aria-disabled]="index() === 0" (click)="go(index() - 1)"><app-icon name="chevronLeft" /></button>
        <button class="nav" type="button" aria-label="Next slide" [attr.aria-disabled]="index() >= slides().length - 1" (click)="go(index() + 1)"><app-icon name="chevronRight" /></button>
      </div>
    </dialog>
  `,
})
export class YearStory {
  year = input.required<number>();
  closed = output<void>();
  protected fmt = fmt;
  protected color = groupColor;
  protected month = monthLabel;
  protected abs = Math.abs;
  private api = inject(Api);
  private dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private track = viewChild.required<ElementRef<HTMLElement>>('track');
  private pips = viewChildren(PipLive);
  protected data = resource({ loader: () => Promise.all([this.api.summary(), this.api.meta()]) });
  protected index = signal(0);
  /** Slide a button or key is scrolling to; passing slides are ignored until it arrives. */
  protected target: number | null = null;
  private celebrated = false;

  protected stats = computed(() => {
    if (!this.data.hasValue()) return null;
    const [s, meta] = this.data.value();
    return storyStats(s.spend, s.income, this.year(), ['Income', ...meta.excludedGroups], athensDay());
  });
  protected slides = computed<Slide[]>(() => {
    const s = this.stats();
    if (!s) return [];
    const all: (Slide | false)[] = [
      { id: 'title', hue: 3, mood: 'happy' },
      s.average !== null && { id: 'total', hue: 1, mood: 'calm' },
      !!s.top.length && { id: 'top', hue: 5, mood: 'happy' },
      !!s.low && { id: 'months', hue: 7, mood: 'calm' },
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

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal?.());
    effect(() => {
      const i = this.index();
      this.pips()[i]?.hop();
      if (i > 0 && i === this.slides().length - 1 && !this.celebrated) {
        this.celebrated = true;
        burst(this.track().nativeElement);
      }
    });
  }

  protected scrolled() {
    const el = this.track().nativeElement;
    const i = Math.round(el.scrollLeft / (el.clientWidth || 1));
    if (this.target !== null && i !== this.target) return;
    this.target = null;
    this.index.set(i);
  }

  protected go(i: number) {
    const to = Math.max(0, Math.min(this.slides().length - 1, i));
    if (to === this.index()) return;
    this.target = to;
    this.index.set(to);
    const el = this.track().nativeElement;
    el.scrollTo?.({ left: to * el.clientWidth, behavior: reducedMotion() ? 'instant' : 'smooth' });
  }

  protected key(e: KeyboardEvent) {
    const to = { ArrowLeft: this.index() - 1, ArrowRight: this.index() + 1, Home: 0, End: this.slides().length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    this.go(to);
  }

  protected close() {
    const d = this.dialog().nativeElement;
    if (d.close) d.close();
    else this.closed.emit();
  }
}
