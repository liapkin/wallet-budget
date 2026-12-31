import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { athensDay } from '../../../shared/src/month.ts';
import { fmt, groupColor, monthLabel } from './format';
import { Icon } from './ui/icons';
import { Pip } from './ui/pip';
import { Refresh } from './ui/refresh';
import { Roll } from './ui/roll';
import { YearStory } from './year-story';

type YearData = {
  year: number; totalCents: number; prevTotalCents: number;
  groups: { group: string; cents: number; prevCents: number; deltaCents: number }[];
  best: { month: string; cents: number } | null; worst: { month: string; cents: number } | null;
};

/** In January the year worth looking at is the one that just ended. */
export const yearToShow = (today: string): number => +today.slice(0, 4) - (today.slice(5, 7) === '01' ? 1 : 0);

@Component({
  selector: 'app-year',
  imports: [Icon, Pip, Roll, RouterLink, YearStory],
  styles: `.stack-title a { color: inherit; text-decoration: none; cursor: pointer; } .stack-title a:hover { text-decoration: underline; } .kpis { grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); } td .dot { margin-right: var(--sp-2); } .neg { color: var(--good); } .delta.up { color: var(--bad); } .delta.down { color: var(--good); }
    @media (max-width: 640px) {
      a.ghost { min-height: 44px; display: inline-flex; align-items: center; }
      /* the hit area covers both lines of the row */
      .stack-title { position: relative; }
      .stack-title a::after { content: ''; position: absolute; inset: -6px 0 -28px; }
    }`,
  template: `
    <div class="page-head">
      <h1>Year</h1>
      <div class="actions">
        <button class="icon ghost" type="button" aria-label="Previous year" (click)="year.set(year() - 1)"><app-icon name="chevronLeft" /></button>
        <strong>{{ year() }}</strong>
        <button class="icon ghost" type="button" aria-label="Next year" (click)="year.set(year() + 1)"><app-icon name="chevronRight" /></button>
        @if (data.hasValue() && data.value()!.totalCents > 0) {
          <button class="primary" type="button" (click)="play($event)">Play story</button>
        }
        <a class="ghost" role="button" [href]="'/api/year/' + year() + '?format=csv'" download>Download CSV</a>
      </div>
    </div>
    @if (data.error()) {
      <p class="err">Failed to load year summary.</p>
    } @else if (!data.value()) {
      <div class="card"><div class="skeleton" style="height: 200px"></div></div>
    } @else if (!data.value()!.totalCents && !data.value()!.prevTotalCents) {
      <div class="card empty"><app-pip scene="no-spending" /><strong>No spending in {{ year() }}</strong></div>
    } @else {
      @let d = data.value()!;
      <div class="kpis">
        <div class="kpi big">
          <div class="label">Spent in {{ d.year }}</div><div class="value"><app-roll [cents]="d.totalCents" /></div>
          <div class="delta" [class.up]="d.totalCents > d.prevTotalCents" [class.down]="d.totalCents < d.prevTotalCents">
            {{ sign(d.totalCents - d.prevTotalCents) }}{{ fmt(abs(d.totalCents - d.prevTotalCents)) }} vs {{ fmt(d.prevTotalCents) }} in {{ d.year - 1 }}
          </div>
        </div>
        @if (d.best; as b) { <div class="kpi"><div class="label">Lowest month</div><div class="value"><app-roll [cents]="b.cents" /></div><div class="sub">{{ month(b.month) }}</div></div> }
        @if (d.worst; as w) { <div class="kpi"><div class="label">Highest month</div><div class="value"><app-roll [cents]="w.cents" /></div><div class="sub">{{ month(w.month) }}</div></div> }
      </div>
      <div class="scroll tall">
        <table class="stack compact">
          <thead><tr><th>Group</th><th class="num">{{ d.year }}</th><th class="num">{{ d.year - 1 }}</th><th class="num">Change</th></tr></thead>
          <tbody>
            @for (g of groups(); track g.group) {
              <tr>
                <td class="stack-title"><a [routerLink]="['/analysis', g.group]" [queryParams]="{ year: year() }"><span class="dot" [style.--dot]="color(g.group)"></span>{{ g.group }}</a></td>
                <td class="num stack-main">{{ fmt(g.cents) }}</td>
                <td class="num muted stack-sub" [attr.data-label]="d.year - 1">{{ fmt(g.prevCents) }}</td>
                <td class="num stack-side" [class.pos]="g.deltaCents < 0" [class.err]="g.deltaCents > 0">{{ sign(g.deltaCents) }}{{ fmt(abs(g.deltaCents)) }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
    @if (opener()) {
      <app-year-story [year]="year()" (closed)="stop()" />
    }
  `,
})
export class Year {
  protected fmt = fmt;
  protected color = groupColor;
  protected month = monthLabel;
  protected abs = Math.abs;
  protected sign = (n: number) => (n > 0 ? '+' : n < 0 ? '-' : '');
  protected year = signal(yearToShow(athensDay()));
  private http = inject(HttpClient);
  private tick = inject(Refresh).tick;
  protected data = resource({
    params: () => ({ y: this.year(), t: this.tick() }),
    loader: ({ params }) => firstValueFrom(this.http.get<YearData>(`/api/year/${params.y}`)),
  });
  /** Button that opened the story; focus returns to it. */
  protected opener = signal<HTMLElement | null>(null);
  protected play(e: Event) {
    this.opener.set(e.currentTarget as HTMLElement);
  }
  protected stop() {
    this.opener()?.focus();
    this.opener.set(null);
  }
  protected groups = computed(() => [...(this.data.value()?.groups ?? [])].sort((a, b) => b.cents - a.cents));
}
