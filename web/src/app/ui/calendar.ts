import { Component, computed, input, linkedSignal } from '@angular/core';
import { fmt, groupColor, HOLLOW } from '../format';
import { hidden } from './privacy';

export type CalendarRow = { id: number; day: number; label: string; group: string; cents: number; core: boolean };

const utc = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o });
const weekday = utc({ weekday: 'short' });
const monthName = utc({ month: 'long' });

/** Month grid shaded by discretionary spend; a day opens its spend records. */
@Component({
  selector: 'app-spend-calendar',
  host: { class: 'card' },
  template: `
    <div class="card-head"><h2>Spending calendar</h2></div>
    <div class="grid">
      @for (w of weekdays; track w) { <span class="wd" aria-hidden="true">{{ w }}</span> }
      @for (c of cells(); track c.d) {
        <button type="button" [style.grid-column-start]="c.d === 1 ? offset() + 1 : null" [class]="'l' + c.level" [class.today]="c.today" [class.sel]="selected() === c.d"
          [disabled]="c.future" [attr.aria-label]="c.aria" [attr.aria-pressed]="selected() === c.d" (click)="selected.set(selected() === c.d ? null : c.d)">
          <b>{{ c.d }}</b>
          @if (c.amount) { <small>{{ c.amount }}</small> }
        </button>
      }
    </div>
    @if (detail(); as det) {
      <div class="detail">
        <h3>{{ det.title }}</h3>
        @if (det.core) { <p class="muted">Includes core lines or one-offs.</p> }
        @if (!det.rows.length) { <p class="muted">No spending recorded.</p> }
        <ul>
          @for (r of det.rows; track r.id) {
            <li>
              <span class="dot" [class.hollow]="hollow(r.group)" [style.--dot]="color(r.group)" [title]="r.group"></span>
              <span class="what">{{ r.label }}</span>
              <span class="num">{{ fmt(r.cents) }}</span>
            </li>
          }
        </ul>
      </div>
    }
  `,
  styles: `
    :host { display: block; container-type: inline-size; }
    .grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--sp-1); }
    .wd { text-align: center; color: var(--muted); font-size: var(--fs-xs); font-weight: 700; }
    button { display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; min-height: 46px; padding: 3px 5px; box-shadow: none; line-height: 1.2; }
    button:disabled { opacity: .4; cursor: default; }
    b { font-size: var(--fs-sm); }
    small { align-self: flex-end; font-size: var(--fs-xs); white-space: nowrap; }
    .l1 { background: color-mix(in oklab, var(--accent) 12%, var(--surface)); }
    .l2 { background: color-mix(in oklab, var(--accent) 22%, var(--surface)); }
    .l3 { background: color-mix(in oklab, var(--accent) 34%, var(--surface)); }
    .l4 { background: color-mix(in oklab, var(--accent) 46%, var(--surface)); }
    .today { outline: 2px solid var(--text); outline-offset: -1px; }
    .sel { border-color: var(--accent); box-shadow: inset 0 0 0 2px var(--accent); }
    @container (max-width: 360px) {
      button { align-items: center; justify-content: center; }
      small { display: none; }
    }
    h3 { margin-top: var(--sp-3); }
    p { margin: 0; font-size: var(--fs-sm); }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-1) 0; border-bottom: 1px solid var(--border); }
    li:last-child { border-bottom: 0; }
    .what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `,
})
export class SpendCalendar {
  month = input.required<string>();
  /** Discretionary cents per day, one entry per day of the month. */
  perDay = input.required<number[]>();
  /** Every spend record of the month, core ones included. */
  rows = input.required<CalendarRow[]>();
  /** Last day that has happened: 0 for a future month, the month length for a past one. */
  day = input.required<number>();
  current = input(false);

  protected fmt = fmt;
  protected color = groupColor;
  protected hollow = (g: string) => HOLLOW.has(g);
  protected weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  protected selected = linkedSignal<string, number | null>({ source: this.month, computation: () => null });

  private date = (d: number) => new Date(`${this.month()}-${String(d).padStart(2, '0')}T00:00:00Z`);
  private title = (d: number) => `${weekday.format(this.date(d))} ${d} ${monthName.format(this.date(d))}`;
  protected offset = computed(() => (this.date(1).getUTCDay() + 6) % 7);

  protected cells = computed(() => {
    const max = Math.max(1, ...this.perDay());
    return this.perDay().map((cents, i) => {
      const d = i + 1;
      const future = d > this.day();
      return {
        d, future,
        today: this.current() && d === this.day(),
        level: hidden() || cents <= 0 ? 0 : Math.ceil((cents / max) * 4),
        amount: cents ? fmt(Math.round(cents / 100) * 100).replace(/\.00$/, '') : '',
        aria: `${this.title(d)}, ${fmt(cents)}`,
      };
    });
  });

  protected detail = computed(() => {
    const d = this.selected();
    if (d === null) return null;
    const rows = this.rows().filter((r) => r.day === d);
    return { title: this.title(d), rows, core: rows.some((r) => r.core) };
  });
}
