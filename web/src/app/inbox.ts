import { Component, ElementRef, afterRenderEffect, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { Api, type CashSplit, type Row } from './api';
import { currencySymbol, dayLabel, fmt, groupColor, groupDot, HOLLOW, parseMoney } from './format';
import { burst } from './ui/burst';
import { Combo, type ComboOption } from './ui/combo';
import { MoneyInput } from './ui/money-input';
import { Pip } from './ui/pip';
import { Refresh } from './ui/refresh';
import { Toast } from './ui/toast';
import { phone } from './ui/viewport';

const errMsg = (e: any) => e?.error?.error ?? (e instanceof Error ? e.message : 'Request failed');
const amount = (r: Row) => (r.type === 'Income' ? '+' : '−') + fmt(Math.abs(r.amountCents));
const daysApart = (a: Row, b: Row) => Math.round(Math.abs(Date.parse(a.dateUtc) - Date.parse(b.dateUtc)) / 86_400_000);

@Component({
  selector: 'app-inbox',
  imports: [Combo, MoneyInput, Pip],
  template: `
    <div class="page-head"><h1>Inbox</h1></div>
    <div class="seg" role="group" aria-label="Inbox">
      <button type="button" [class.on]="tab() === 'dups'" (click)="tab.set('dups')">{{ phone() ? 'Duplicates' : 'Possible duplicates' }} {{ count(dups.value()?.length ?? 0) }}</button>
      <button type="button" [class.on]="tab() === 'cash'" (click)="tab.set('cash')">Cash {{ count((cash.value()?.items?.length ?? 0) + (splits.value()?.items?.length ?? 0)) }}</button>
      <button type="button" [class.on]="tab() === 'unc'" (click)="tab.set('unc')">To check {{ count(unc.value()?.length ?? 0) }}</button>
    </div>

    @if (tab() === 'dups') {
      @if (dups.error()) {
        <p class="err">Failed to load possible duplicates.</p>
      } @else if (!dups.hasValue()) {
        <div class="skeleton" style="height: 10rem"></div>
      } @else if (!dups.value()!.length) {
        <div class="empty" #clear><app-pip scene="all-clear" /><strong>All clear</strong><span>No possible duplicates.</span></div>
      } @else {
        @for (p of dups.value()!; track p.a.id + '-' + p.b.id) {
          <section class="card">
            <div class="card-head">
              <span class="muted">{{ p.hidden ? 'Hidden as a duplicate, but the names differ' : 'Differ by ' + fmt(diff(p.a, p.b)) }}, {{ daysApart(p.a, p.b) }} {{ daysApart(p.a, p.b) === 1 ? 'day' : 'days' }} apart</span>
              <div class="actions">
                <button class="primary" (click)="decide(p.a, p.b, 'dup')">Same payment</button>
                <button (click)="decide(p.a, p.b, 'not')">Different</button>
              </div>
            </div>
            <div class="pair">
              @for (r of [p.a, p.b]; track r.id) {
                <dl class="rec">
                  <dt>Date</dt><dd>{{ day(r.dateUtc) }}</dd>
                  <dt>Account</dt><dd>{{ r.account }}</dd>
                  <dt>Note</dt><dd>{{ r.note || '—' }}</dd>
                  <dt>Category</dt><dd>{{ r.category || '—' }}</dd>
                  <dt>Payment</dt><dd>{{ r.paymentType || '—' }}</dd>
                  <dt>Amount</dt><dd class="strong">{{ amount(r) }}</dd>
                </dl>
              }
            </div>
          </section>
        }
      }
    } @else if (tab() === 'cash') {
      @if (cash.error() || splits.error()) {
        <p class="err">Failed to load cash withdrawals.</p>
      } @else if (!cash.hasValue() || !splits.hasValue()) {
        <div class="skeleton" style="height: 10rem"></div>
      } @else if (!cash.value()!.cashAccountId) {
        <div class="empty"><strong>No Wallet account named Cash</strong></div>
      } @else if (!cash.value()!.items.length && !splits.value()!.items.length) {
        <div class="empty" #clear><app-pip scene="all-clear" /><strong>All clear</strong><span>Every ATM withdrawal is a transfer to Cash.</span></div>
      } @else {
        @for (r of cash.value()!.items; track r.id) {
          <section class="card">
            <div class="card-head">
              <span class="muted">Pairs as a Wallet transfer of {{ fmt(abs(r)) }} from {{ r.account }} to Cash</span>
              <div class="actions"><button class="primary" [disabled]="adding() !== null" (click)="topUp(r)">Add to Cash</button></div>
            </div>
            <dl class="rec">
              <dt>Date</dt><dd>{{ day(r.dateUtc) }}</dd>
              <dt>Account</dt><dd>{{ r.account }}</dd>
              <dt>Note</dt><dd>{{ r.note || '—' }}</dd>
              <dt>Amount</dt><dd class="strong">{{ amount(r) }}</dd>
            </dl>
          </section>
        }
        @for (r of splits.value()!.items; track r.id) {
          <section class="card">
            <div class="card-head">
              <span class="muted">What did the {{ fmt(abs(r)) }} of {{ day(r.dateUtc) }} from {{ r.account }} pay?</span>
              <div class="actions">
                <button class="ghost" [disabled]="adding() !== null" (click)="skip(r)">Skip</button>
                @if (confirm() === r.id) {
                  <button class="ghost" (click)="confirm.set(null)">Cancel</button>
                  <button class="primary" [disabled]="adding() !== null || !canSplit(r)" (click)="split(r)">Confirm</button>
                } @else {
                  <button class="primary" [disabled]="adding() !== null || !canSplit(r)" (click)="confirm.set(r.id)">Create in Wallet</button>
                }
              </div>
            </div>
            <div class="split">
              @for (p of r.parts; track p.key) {
                <label class="field">{{ p.label }}<span class="affix" [attr.data-pre]="currencySymbol()"><input class="in-affix" appMoney type="text" [value]="entered(r, p.key, p.cents)" (input)="enter(r, p.key, $event)" /></span></label>
              }
              @if (splits.value()!.emergency; as name) {
                <label class="field">{{ name }}<span class="affix" [attr.data-pre]="currencySymbol()"><input class="in-affix" appMoney type="text" [value]="entered(r, EMERGENCY, 0)" (input)="enter(r, EMERGENCY, $event)" /></span></label>
              }
            </div>
            @if (!r.paired) {
              <p class="muted">Add to Cash first.</p>
            } @else if (left(r) < 0) {
              <p class="err">{{ fmt(-left(r)) }} more than was withdrawn.</p>
            } @else {
              <p class="muted">Creates in Wallet, account Cash: {{ preview(r) || 'nothing yet' }}. Rest {{ fmt(left(r)) }} stays in Cash.</p>
            }
          </section>
        }
      }
    } @else {
      @if (unc.error()) {
        <p class="err">Failed to load unclassified records.</p>
      } @else if (!unc.hasValue()) {
        <div class="skeleton" style="height: 10rem"></div>
      } @else if (!unc.value()!.length) {
        <div class="empty" #clear><app-pip scene="all-clear" /><strong>All clear</strong><span>Every record has a clear group.</span></div>
      } @else {
        <div class="scroll tall">
          <table class="stack">
            <thead>
              <tr>
                <th><input type="checkbox" aria-label="Select all" [checked]="allSelected()" (change)="toggleAll()" /></th>
                <th>Date</th><th>Note</th><th>Suggested</th><th>Group</th><th class="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              @for (r of unc.value()!; track r.id) {
                <tr>
                  <td class="sel"><label><input type="checkbox" aria-label="Select record" [checked]="sel().has(r.id)" (change)="toggle(r.id)" /></label></td>
                  <td class="nowrap muted date">{{ day(r.dateUtc) }}</td>
                  <td class="stack-title">
                    <div class="strong">{{ r.note || '—' }}</div>
                    <div class="muted sm">{{ r.account }} @if (r.category) { <span>{{ r.category }}</span> }</div>
                  </td>
                  <td class="sugg" data-label="Suggested" [class.stack-hide]="!r.suggestion">
                    @if (r.suggestion; as s) {
                      <button class="chip" [title]="'Accept ' + s.group" (click)="apply([r.id], s.group)">
                        <span class="dot" [class.hollow]="hollow(s.group)" [style.--dot]="color(s.group)"></span>{{ s.group }}
                      </button>
                    }
                  </td>
                  <td class="gcell" data-label="Group">
                    <app-combo [options]="groupOptions()" [value]="''" placeholder="Set group" (changed)="$event && apply([r.id], $event)" ariaLabel="Group" />
                    <button class="link" (click)="kw.set(kw()?.id === r.id ? null : { id: r.id, keyword: r.note, group: r.suggestion?.group ?? '' })">Always</button>
                    @if (kw()?.id === r.id) {
                      <form class="popover" (submit)="addKeyword($event)">
                        <div class="pform">
                          <span>Always classify notes containing</span>
                          <input name="keyword" [value]="kw()!.keyword" required />
                          <span>as</span>
                          <app-combo [options]="groupOptions()" [value]="kw()!.group" ariaLabel="Group" (changed)="kw.set({ ...kw()!, group: $event })" />
                          <div class="row"><button type="button" class="ghost" (click)="kw.set(null)">Cancel</button><button class="primary" [disabled]="!kw()!.group">Save rule</button></div>
                        </div>
                      </form>
                    }
                  </td>
                  <td class="num strong amt" [class.pos]="r.type === 'Income'">{{ amount(r) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (sel().size) {
          <div class="savebar">
            <span class="muted">{{ sel().size }} selected</span>
            <app-combo [options]="groupOptions()" [(value)]="bulkGroup" placeholder="Group" ariaLabel="Bulk group" />
            <button class="primary" [disabled]="!bulkGroup()" (click)="apply([...sel()], bulkGroup()!)">Apply to {{ sel().size }}</button>
          </div>
        }
      }
    }
  `,
  styles: `
    .seg { margin-bottom: var(--sp-4); }
    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-4); }
    .rec { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-1) var(--sp-3); margin: 0; }
    .rec dt { color: var(--muted); }
    .rec dd { margin: 0; overflow-wrap: anywhere; }
    .split { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: var(--sp-3); }
    .split .affix { display: flex; }
    .split input { flex: 1; width: 100%; }
    .sm { font-size: var(--fs-xs); }
    .gcell { position: relative; white-space: nowrap; }
    .popover { white-space: normal; min-width: 18rem; max-width: calc(100vw - 2rem); }
    .pform { display: flex; flex-direction: column; gap: var(--sp-2); font-size: var(--fs-sm); }
    .pform .row { display: flex; justify-content: flex-end; gap: var(--sp-2); }
    @media (max-width: 640px) {
      .seg { display: flex; flex-wrap: nowrap; }
      .seg button { flex: 1 1 0; min-width: 0; padding-inline: 2px; font-size: min(var(--fs-xs), 3.6vw); overflow-wrap: anywhere; }
      .card-head .actions { width: 100%; }
      .card-head .actions button { flex: 1; }
      /* a pair: three aligned columns per record so the differences line up; labels stay for screen readers */
      .pair { grid-template-columns: 1fr; gap: var(--sp-2); }
      .pair .rec { grid-template-columns: minmax(0, 5rem) minmax(min-content, 1fr) minmax(min-content, 6.7rem); gap: 0 6px; }
      .pair .rec + .rec { border-top: 1px dashed var(--border); padding-top: var(--sp-2); }
      .pair dt { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      .pair dd { font-size: var(--fs-xs); overflow-wrap: break-word; }
      .pair dd:nth-of-type(1) { grid-area: 1 / 1 / auto / 3; }
      .pair dd:nth-of-type(6) { grid-area: 1 / 3; text-align: right; }
      .pair dd:nth-of-type(1), .pair dd:nth-of-type(6) { font-size: var(--fs); font-weight: 700; }
      .pair dd:nth-of-type(3) { grid-area: 2 / 1 / auto / -1; font-size: var(--fs); }
      .pair dd:nth-of-type(2) { grid-area: 3 / 1; }
      .pair dd:nth-of-type(4) { grid-area: 3 / 2; }
      .pair dd:nth-of-type(5) { grid-area: 3 / 3; text-align: right; }
      /* unclassified: one list card; checkbox, note and amount on the first line */
      table.stack { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r); box-shadow: var(--shadow); }
      .stack tr { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: var(--sp-2); margin: 0; border: 0; border-radius: 0; background: none; }
      .stack tr + tr { border-top: 1px dashed var(--border); }
      .stack td { width: auto; padding: 0; }
      .stack td.sel { grid-area: 1 / 1 / 3 / 2; align-items: flex-start; }
      .sel label { min-width: 44px; justify-content: center; }
      .stack td.stack-title { grid-area: 1 / 2; }
      .stack-title .sm { font-weight: 400; }
      .stack td.amt { grid-area: 1 / 3; align-items: flex-start; }
      .stack td.date { grid-area: 2 / 2 / auto / -1; justify-content: flex-start; font-size: var(--fs-xs); }
      .stack td.sugg { grid-column: 2 / -1; justify-content: flex-start; padding-top: var(--sp-1); }
      .stack td.sugg.stack-hide { display: none; }
      .stack td.gcell { grid-column: 1 / -1; padding-top: var(--sp-1); }
      .stack td.gcell::before { content: none; }
      .stack .gcell > app-combo { flex: 1; width: auto; min-width: 0; }
      .popover { min-width: 0; width: calc(100vw - 4rem); }
    }
  `,
})
export class Inbox {
  private api = inject(Api);
  private toast = inject(Toast);
  private refresh = inject(Refresh);
  protected fmt = fmt;
  protected phone = phone;
  protected count = (n: number) => (phone() ? String(n) : `(${n})`);
  protected amount = amount;
  protected daysApart = daysApart;
  protected day = dayLabel;
  protected color = groupColor;
  protected hollow = (g: string) => HOLLOW.has(g);
  protected abs = (r: Row) => Math.abs(r.amountCents);
  protected diff = (a: Row, b: Row) => Math.abs(Math.abs(a.amountCents) - Math.abs(b.amountCents));

  protected currencySymbol = currencySymbol;
  protected readonly EMERGENCY = 'emergency:';
  protected confirm = signal<number | null>(null);
  // typed amounts by "record:line"; untouched inputs keep the server's suggestion
  private typed = signal<Record<string, string>>({});

  protected tab = signal<'dups' | 'cash' | 'unc'>('dups');
  protected sel = signal<Set<number>>(new Set());
  protected bulkGroup = signal<string | null>(null);
  protected kw = signal<{ id: number; keyword: string; group: string } | null>(null);

  protected meta = resource({ params: () => this.refresh.tick(), loader: () => this.api.meta() });
  protected dups = resource({ params: () => this.refresh.tick(), loader: () => this.api.possibleDuplicates() });
  protected cash = resource({ params: () => this.refresh.tick(), loader: () => this.api.cashTopups() });
  protected splits = resource({ params: () => this.refresh.tick(), loader: () => this.api.cashSplits() });
  protected unc = resource({ params: () => this.refresh.tick(), loader: () => this.api.unclassified() });

  protected groupOptions = computed<ComboOption[]>(() =>
    (this.meta.value()?.groups ?? []).map((g) => ({ value: g, label: g, ...groupDot(g) })));
  protected allSelected = computed(() => !!this.unc.value()?.length && this.sel().size === this.unc.value()!.length);

  private clear = viewChild<ElementRef<HTMLElement>>('clear');
  /** Segment a successful action was taken on, until its reload lands. */
  private acted: 'dups' | 'cash' | 'unc' | null = null;

  constructor() {
    afterRenderEffect(() => {
      const tab = this.tab();
      const loading = { dups: [this.dups], cash: [this.cash, this.splits], unc: [this.unc] }[tab].some((r) => r.isLoading());
      const el = this.clear();
      if (loading || !this.acted) return;
      if (el && this.acted === tab) burst(el.nativeElement);
      this.acted = null;
    });
    // Drop selections and popovers for rows that no longer exist after a reload.
    effect(() => {
      const ids = new Set((this.unc.value() ?? []).map((r) => r.id));
      this.sel.update((s) => new Set([...s].filter((id) => ids.has(id))));
      if (this.kw() && !ids.has(this.kw()!.id)) this.kw.set(null);
    });
  }

  protected toggle(id: number) {
    this.sel.update((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }

  protected toggleAll() {
    this.sel.set(this.allSelected() ? new Set() : new Set((this.unc.value() ?? []).map((r) => r.id)));
  }

  private async run(fn: () => Promise<unknown>, ok: string) {
    const tab = this.tab();
    try {
      await fn();
    } catch (e) {
      this.toast.show(errMsg(e), 'err');
      return false;
    }
    this.toast.show(ok);
    this.acted = tab;
    this.refresh.tick.update((n) => n + 1);
    return true;
  }

  protected decide(a: Row, b: Row, decision: 'dup' | 'not') {
    return this.run(() => this.api.decideDuplicate(a.id, b.id, decision), decision === 'dup' ? 'Marked as same payment' : 'Marked as different');
  }

  protected adding = signal<number | null>(null);
  protected async topUp(r: Row) {
    // one Wallet write per click: a double click would create two records
    if (this.adding() !== null) return;
    this.adding.set(r.id);
    await this.run(() => this.api.cashTopUp(r.id), 'Transfer to Cash added');
    this.adding.set(null);
  }

  protected entered(r: CashSplit, key: string, suggested: number) {
    return this.typed()[`${r.id}:${key}`] ?? (suggested ? String(suggested / 100) : '');
  }
  protected enter(r: CashSplit, key: string, e: Event) {
    this.typed.update((t) => ({ ...t, [`${r.id}:${key}`]: (e.target as HTMLInputElement).value }));
    this.confirm.set(null);
  }
  private parts(r: CashSplit) {
    return r.parts
      .map((p) => ({ key: p.key, label: p.label, cents: parseMoney(this.entered(r, p.key, p.cents)) ?? 0 }))
      .filter((p) => p.cents > 0);
  }
  private emergencyCents(r: CashSplit) {
    return this.splits.value()?.emergency ? (parseMoney(this.entered(r, this.EMERGENCY, 0)) ?? 0) : 0;
  }
  protected left(r: CashSplit) {
    return this.abs(r) - this.parts(r).reduce((s, p) => s + p.cents, this.emergencyCents(r));
  }
  protected preview(r: CashSplit) {
    const rest = this.emergencyCents(r);
    const items = this.parts(r).map((p) => `${p.label} ${fmt(p.cents)}`);
    if (rest) items.push(`transfer to ${this.splits.value()!.emergency} ${fmt(rest)}`);
    return items.join(', ');
  }
  protected canSplit(r: CashSplit) {
    return r.paired && this.left(r) >= 0 && this.left(r) < this.abs(r);
  }
  protected async split(r: CashSplit) {
    if (this.adding() !== null) return;
    this.adding.set(r.id);
    const parts = this.parts(r).map(({ key, cents }) => ({ key, cents }));
    // a failed write may still have created records: reload so the card reflects what the server decided
    if (!(await this.run(() => this.api.cashSplit(r.id, parts, this.emergencyCents(r)), 'Added to Wallet'))) this.refresh.tick.update((n) => n + 1);
    this.confirm.set(null);
    this.adding.set(null);
  }
  protected async skip(r: CashSplit) {
    if (this.adding() !== null) return;
    this.adding.set(r.id);
    await this.run(() => this.api.skipCashSplit(r.id), 'Skipped');
    this.adding.set(null);
  }

  protected async apply(ids: number[], group: string) {
    if (await this.run(() => this.api.bulkGroup(ids, group), `${ids.length} moved to ${group}`)) this.bulkGroup.set(null);
  }

  protected async addKeyword(e: Event) {
    e.preventDefault();
    const keyword = String(new FormData(e.target as HTMLFormElement).get('keyword')).trim();
    const group = this.kw()!.group;
    if (await this.run(() => this.api.addKeyword(keyword, group), `Rule saved: "${keyword}" → ${group}`)) this.kw.set(null);
  }
}
