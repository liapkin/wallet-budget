import { Component, computed, inject, resource, signal } from '@angular/core';
import { axisEuro, currencySymbol, fmt } from './format.ts';
import { athensDay } from '../../../shared/src/month.ts';
import { byYear, type Cell } from '../../../shared/src/summary.ts';
import { Api } from './api';
import { chartColor, shortMonth } from './format';
import { ChartView } from './ui/chart';
import { Icon } from './ui/icons';
import { isDark } from './ui/theme';
import { Pip } from './ui/pip';
import { Refresh } from './ui/refresh';
import { phone } from './ui/viewport';

const COUNTED = ['Takeout', 'Kiosk'];
const FIXED = ['Groceries', 'Takeout', 'Cafes & eating out', 'Kiosk', 'Fuel', 'Transport', 'Housing', 'Shopping'];
const DAILY = ['Groceries', 'Takeout', 'Cafes & eating out', 'Kiosk', 'Work food', 'Fuel', 'Transport'];
const RANGES = [{ label: '12 mo', n: 12 }, { label: '24 mo', n: 24 }, { label: 'All', n: 0 }];

@Component({
  selector: 'app-history',
  imports: [ChartView, Icon, Pip],
  styles: `
    .sep { border-left: 2px solid var(--border); }
    td small { display: block; font-size: var(--fs-xs); line-height: 1.2; }
    tfoot td { font-weight: 600; border-top: 2px solid var(--border); background: var(--surface-2); }
    tfoot tr:last-child td { border-bottom: 0; }
    .sticky-first tfoot td:first-child { background: var(--surface-2); }
    .badge { cursor: help; }
    th { white-space: normal; min-width: 5.5rem; line-height: 1.2; vertical-align: bottom; }
    th:first-child { min-width: 0; }
    .zero { color: var(--muted); opacity: 0.6; }
    @media (max-width: 640px) {
      /* one list card, one compact line pair per period; tap shows the rest. Heat tints only read across a grid. */
      table.stack { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r); box-shadow: var(--shadow); }
      .stack tr { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: var(--sp-3); margin: 0; border: 0; border-radius: 0; cursor: pointer; }
      .stack tbody tr + tr, .stack tfoot tr { border-top: 1px dashed var(--border); }
      .stack tbody tr { background: none; }
      .stack tr { padding-block: var(--sp-2); min-height: 44px; }
      .stack tr td, .stack tbody tr:last-child td { padding-block: 0; }
      .stack tr.open td:not(.stack-hide) { padding-block: var(--sp-1); }
      .stack td { background: none !important; position: static; width: auto; }
      .stack .sep { border-left: 0; }
      .stack tfoot td { border-top: 0; }
      .stack tr td { display: none; grid-column: 1 / -1; }
      .stack tr.open td:not(.stack-hide) { display: flex; }
      .stack tbody tr td.stack-title, .stack tfoot td.stack-title { display: block; grid-area: 1 / 1 / auto / 3; text-align: left; }
      .stack tr td.tot { display: block; grid-area: 1 / 3; align-self: center; font-weight: 700; }
      .stack tr td.sav:not(.stack-hide), .stack tr td.inc:not(.stack-hide) { display: flex; gap: var(--sp-1); justify-content: flex-start; font-size: var(--fs-xs); }
      .stack tr td.sav { grid-area: 2 / 1; padding-left: calc(14px + var(--sp-1)); }
      .stack tr td.inc { grid-area: 2 / 2 / auto / -1; }
      .stack td.tot::before { content: none; }
      .stack td.sav::before, .stack td.inc::before { font-size: var(--fs-xs); }
      .stack td small { display: inline; margin-left: var(--sp-2); }
      button.period:not(.icon) { min-height: 0; display: inline-flex; align-items: center; gap: var(--sp-1); padding: 0; border: 0; background: none; box-shadow: none; text-align: left; }
      .period app-icon { display: inline-flex; color: var(--muted); }
      .open .period app-icon { transform: rotate(90deg); }
      .card-head .seg button { white-space: normal; }
    }
  `,
  template: `
    <div class="page-head">
      <h1>History</h1>
      <div class="actions">
        @if (!yearly()) {
          <div class="seg" role="group" aria-label="Range">
            @for (r of ranges; track r.label) {
              <button [class.on]="range() === r.n" (click)="range.set(r.n)">{{ r.label }}</button>
            }
          </div>
        }
        <div class="seg" role="group" aria-label="Grouping">
          <button [class.on]="!yearly()" (click)="yearly.set(false)">Month</button>
          <button [class.on]="yearly()" (click)="yearly.set(true)">Year</button>
        </div>
      </div>
    </div>
    @if (data.error() || meta.error()) {
      <p class="err">Could not load history. <button type="button" (click)="data.reload(); meta.reload()">Retry</button></p>
    } @else if (!data.value() || !meta.value()) {
      <div class="card"><div class="skeleton" style="height: 300px"></div></div>
      <div class="card"><div class="skeleton" style="height: 220px"></div></div>
    } @else if (!rows().length) {
      <div class="card empty"><app-pip scene="no-history" /><strong>No history yet</strong><span>Add records to see spending over time.</span></div>
    } @else {
      <section class="card">
        <div class="card-head">
          <h2>Spend by group</h2>
          <div class="seg" role="group" aria-label="Groups">
            <button [class.on]="daily()" (click)="daily.set(true)">Food &amp; daily</button>
            <button [class.on]="!daily()" (click)="daily.set(false)">All spend</button>
          </div>
        </div>
        <app-chart [option]="chart()" [height]="chartH()" />
      </section>

      <div class="scroll tall">
        <table class="sticky-first stack">
          <thead>
            <tr>
              <th>{{ yearly() ? 'Year' : 'Month' }}</th>
              @for (c of cols(); track c) {
                <th class="num">{{ c }}</th>
              }
              <th class="num">Total spend</th>
              <th class="num sep">Invested</th>
              <th class="num">Income</th>
              <th class="num">Saved</th>
              @if (yearly()) {
                <th class="num">Avg / month</th>
              }
            </tr>
          </thead>
          <tbody>
            @for (r of rows(); track r.period) {
              <tr [class.open]="phone() && open() === r.period" (click)="toggle(r.period)">
                <td class="nowrap stack-title">
                  @if (phone()) {
                    <button type="button" class="period" [attr.aria-expanded]="open() === r.period"><app-icon name="chevronRight" [size]="14" />{{ r.label }}</button>
                  } @else {
                    {{ r.label }}
                  }
                  @if (r.lower) {
                    <span class="badge" title="records are incomplete before the configured month">lower bound</span>
                  }
                </td>
                @for (c of cols(); track c) {
                  <td class="num" [class.stack-hide]="!r.cells[c]?.cents" [attr.data-label]="c" [style.background]="tint(r.cells[c]?.cents ?? 0, c)">
                    <span>
                      @if (r.cells[c]?.cents) { {{ fmt(r.cells[c].cents) }} } @else { <span class="zero">–</span> }
                      @if (counted.includes(c) && r.cells[c]) {
                        <small class="muted">{{ r.cells[c].count }} {{ c === 'Takeout' ? 'orders' : 'visits' }}</small>
                      }
                    </span>
                  </td>
                }
                <td class="num strong tot" data-label="Total spend">{{ fmt(r.total) }}</td>
                <td class="num sep" [class.stack-hide]="!r.invested" data-label="Invested">@if (r.invested) { {{ fmt(r.invested) }} } @else { <span class="zero">–</span> }</td>
                <td class="num inc" [class.stack-hide]="!r.income" data-label="Income">@if (r.income) { {{ fmt(r.income) }} } @else { <span class="zero">–</span> }</td>
                <td class="num sav" [class.stack-hide]="r.income <= 0" data-label="Saved" [class.err]="r.income > 0 && r.total > r.income">@if (r.income > 0) { {{ saved(r.income, r.total) }} } @else { <span class="zero">–</span> }</td>
                @if (yearly()) {
                  <td class="num" data-label="Avg / month">{{ fmt(r.avg) }}</td>
                }
              </tr>
            }
          </tbody>
          <tfoot>
            @for (f of foot(); track f.label) {
              <tr [class.open]="phone() && open() === f.label" (click)="toggle(f.label)">
                <td class="nowrap stack-title">
                  @if (phone()) {
                    <button type="button" class="period" [attr.aria-expanded]="open() === f.label"><app-icon name="chevronRight" [size]="14" />{{ f.label }}</button>
                  } @else {
                    {{ f.label }}
                  }
                </td>
                @for (c of cols(); track c) {
                  <td class="num" [class.stack-hide]="!f.cells[c]" [attr.data-label]="c">@if (f.cells[c]) { {{ fmt(f.cells[c]) }} } @else { <span class="zero">–</span> }</td>
                }
                <td class="num tot" data-label="Total spend">{{ fmt(f.total) }}</td>
                <td class="num sep" [class.stack-hide]="!f.invested" data-label="Invested">@if (f.invested) { {{ fmt(f.invested) }} } @else { <span class="zero">–</span> }</td>
                <td class="num inc" [class.stack-hide]="!f.income" data-label="Income">@if (f.income) { {{ fmt(f.income) }} } @else { <span class="zero">–</span> }</td>
                <td class="num sav" [class.stack-hide]="f.income <= 0" data-label="Saved">@if (f.income > 0) { {{ saved(f.income, f.total) }} } @else { <span class="zero">–</span> }</td>
                @if (yearly()) {
                  <td class="num stack-hide"></td>
                }
              </tr>
            }
          </tfoot>
        </table>
      </div>
    }
  `,
})
export class History {
  protected fmt = fmt;
  protected phone = phone;
  /** Period or footer label expanded on phones. */
  protected open = signal('');
  protected toggle(key: string) {
    if (phone()) this.open.update((v) => (v === key ? '' : key));
  }
  protected chartH = computed(() => (phone() ? 260 : 320));
  protected counted = COUNTED;
  protected ranges = RANGES;
  protected yearly = signal(false);
  protected daily = signal(true);
  protected range = signal(12);
  private api = inject(Api);
  private tick = inject(Refresh).tick;
  protected data = resource({ params: () => this.tick(), loader: () => this.api.summary() });
  protected meta = resource({ params: () => this.tick(), loader: () => this.api.meta() });
  private excluded = computed(() => new Set([...(this.meta.value()?.excludedGroups ?? []), 'Income']));
  protected cols = computed(() => (this.meta.value()?.groups ?? []).filter((g) => !this.excluded().has(g)));

  /** Periods in range, ascending, each with its months. */
  private periods = computed(() => {
    const spend = this.data.value()?.spend ?? {};
    const src = this.yearly() ? byYear(spend) : spend;
    let keys = Object.keys(src).sort();
    if (!this.yearly() && this.range()) keys = keys.slice(-this.range());
    const months = Object.keys(spend);
    return keys.map((period) => ({
      period,
      cells: src[period] as Record<string, Cell>,
      months: months.filter((m) => m.startsWith(period)),
    }));
  });

  protected rows = computed(() => {
    const ex = this.excluded();
    const from = this.meta.value()?.completeFrom;
    const income = this.data.value()?.income ?? {};
    return this.periods()
      .map(({ period, cells, months }) => {
        const total = Object.entries(cells).reduce((a, [g, c]) => a + (ex.has(g) ? 0 : c.cents), 0);
        return {
          period, cells, total,
          label: this.yearly() ? period : shortMonth(period),
          invested: cells['Investing']?.cents ?? 0,
          avg: Math.round(total / months.length),
          income: months.reduce((s, m) => s + (income[m] ?? 0), 0),
          lower: !!from && months.some((m) => m < from),
        };
      })
      .reverse();
  });

  /** Share of income not spent; negative when spend exceeds income. */
  protected saved = (income: number, spend: number) => `${Math.round(((income - spend) / income) * 100)}%`;

  private colMax = computed(() => {
    const out: Record<string, number> = {};
    for (const c of this.cols()) out[c] = Math.max(0, ...this.rows().map((r) => r.cells[c]?.cents ?? 0));
    return out;
  });

  protected tint(cents: number, col: string) {
    const max = this.colMax()[col];
    return max > 0 && cents > 0 ? `color-mix(in srgb, var(--accent) ${Math.round((cents / max) * 22)}%, transparent)` : null;
  }

  protected foot = computed(() => {
    const rows = this.rows();
    const n = this.periods().reduce((s, p) => s + p.months.length, 0) || 1;
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
    const total = {
      label: 'Total',
      cells: Object.fromEntries(this.cols().map((c) => [c, sum((r) => r.cells[c]?.cents ?? 0)])),
      total: sum((r) => r.total),
      invested: sum((r) => r.invested),
      income: sum((r) => r.income),
    };
    const avg = (v: number) => Math.round(v / n);
    return [
      total,
      {
        label: 'Avg / month',
        cells: Object.fromEntries(Object.entries(total.cells).map(([c, v]) => [c, avg(v)])),
        total: avg(total.total),
        invested: avg(total.invested),
        income: avg(total.income),
      },
    ];
  });

  protected chart = computed(() => {
    // Reads the theme so the chart recomputes on toggle; the getComputedStyle reads below are not reactive.
    isDark();
    const symbol = currencySymbol();
    const ps = this.periods();
    const cols = this.cols();
    const daily = this.daily();
    const fixed = (daily ? DAILY : FIXED).filter((g) => cols.includes(g));
    const other = daily ? [] : cols.filter((g) => !FIXED.includes(g));
    const val = (cells: Record<string, Cell>, gs: string[]) => gs.reduce((s, g) => s + (cells[g]?.cents ?? 0), 0);
    const now = athensDay().slice(0, this.yearly() ? 4 : 7);
    const inProgressSet = new Set(ps.filter((p) => p.period === now).map((p) => p.period));
    const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const surface = css('--surface');
    const groups = [
      ...fixed.map((g) => ({ name: g, color: chartColor(g), gs: [g], op: 1 })),
      ...(other.length ? [{ name: 'Other', color: chartColor('Other'), gs: other, op: 0.55 }] : []),
    ];
    const series = groups.map((s, si) => ({
      name: s.name,
      type: 'bar',
      stack: 'spend',
      color: s.color,
      barMaxWidth: 44,
      barCategoryGap: '30%',
      data: ps.map((p) => {
        const v = val(p.cells, s.gs);
        // topmost non-zero segment of the stack gets the rounded corners
        const top = !groups.slice(si + 1).some((o) => val(p.cells, o.gs) > 0);
        return {
          value: v,
          itemStyle: {
            color: s.color,
            opacity: s.op * (inProgressSet.has(p.period) ? 0.6 : 1),
            borderColor: surface,
            borderWidth: 1.5,
            borderRadius: top ? [3, 3, 0, 0] : 0,
          },
        };
      }),
    }));
    return {
      grid: { left: 8, right: 16, top: phone() ? 60 : 44, bottom: 8, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: { axisValue: string; seriesName: string; value: number; marker: string }[]) => {
          const rows = params.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
          const total = rows.reduce((s, p) => s + p.value, 0);
          const periodKey = ps.find((p) => (this.yearly() ? p.period : shortMonth(p.period)) === params[0]?.axisValue)?.period;
          const inProgress = inProgressSet.has(periodKey ?? '') ? '<div style="opacity:.7">Month in progress</div>' : '';
          return (
            `<strong>${params[0]?.axisValue ?? ''}</strong>${inProgress}` +
            rows.map((p) => `<div style="display:flex;justify-content:space-between;gap:16px">${p.marker}<span style="flex:1">${p.seriesName}</span><span>${fmt(p.value)}</span></div>`).join('') +
            `<div style="display:flex;justify-content:space-between;gap:16px;margin-top:4px;padding-top:4px;border-top:1px solid ${css('--border')};font-weight:600"><span>Total</span><span>${fmt(total)}</span></div>`
          );
        },
      },
      xAxis: {
        type: 'category',
        data: ps.map((p) => this.yearly() ? p.period : shortMonth(p.period)),
        axisLabel: {
          formatter: (label: string) => {
            const periodKey = ps.find((p) => (this.yearly() ? p.period : shortMonth(p.period)) === label)?.period;
            return inProgressSet.has(periodKey ?? '') ? `{inprogress|${label}}` : label;
          },
          rich: {
            inprogress: {
              fontStyle: 'italic',
              color: css('--muted'),
            },
          },
        },
      },
      yAxis: {
        type: 'value',
        axisLabel: { formatter: axisEuro(symbol) },
        splitLine: { lineStyle: { type: 'dashed', opacity: 0.35 } },
      },
      series,
    };
  });
}
