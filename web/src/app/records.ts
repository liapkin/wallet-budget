import { Component, computed, DestroyRef, effect, ElementRef, inject, resource, signal, viewChild } from '@angular/core';
import { Location } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { currencySymbol, fmt, parseMoney, val } from './format.ts';
import { Api, type Row } from './api';
import { athensDay } from '../../../shared/src/month.ts';
import { parseSpoken, type parseEntry } from '../../../shared/src/quick-entry.ts';
import { athensNow, currentMonth, dayLabel, groupColor, groupDot, HOLLOW } from './format';
import { storageKey } from './ui/demo';
import { Combo, type ComboOption } from './ui/combo';
import { DateTime } from './ui/date-time';
import { Icon } from './ui/icons';
import { Mic } from './ui/mic';
import { MoneyInput } from './ui/money-input';
import { MonthPicker } from './ui/month-picker';
import { Pip } from './ui/pip';
import { recordsPlace } from './place-facts';
import { PlaceScene } from './ui/harbour/place';
import { live, Refresh } from './ui/refresh';
import { Toast } from './ui/toast';
import { phone } from './ui/viewport';

type Prefill = NonNullable<ReturnType<typeof parseEntry>> & { when?: string };

const errMsg = (e: any) => e?.error?.error ?? (e instanceof Error ? e.message : 'Request failed');

@Component({
  selector: 'app-records',
  imports: [Combo, DateTime, Icon, Mic, MoneyInput, MonthPicker, Pip, PlaceScene],
  template: `
    <div class="top">
    <div class="page-head">
      <h1>Records</h1>
      <div class="actions">
        @if (!phone()) { <button type="button" [disabled]="!visible().length" (click)="exportCsv()">Export CSV</button> }
        <button class="primary add" [attr.aria-label]="phone() ? 'Add expense' : null" (click)="openAdd()"><app-icon name="plus" [size]="16" /> {{ phone() ? 'Add' : 'Add expense' }}</button>
      </div>
    </div>
    @if (scene(); as s) { <app-place [place]="s.place" [mood]="s.mood" [message]="s.message" [sub]="s.sub" /> } @else if (sceneSoon()) { <div class="scene-wait skeleton"></div> }

    <div class="filters">
      <input class="search desk" type="search" placeholder="Search notes" aria-label="Search notes" [value]="searchText()" (input)="onSearch($event)" />
      <app-month-picker [(month)]="month" [months]="meta.value()?.months ?? null" />
      @if (!phone()) { <app-combo [options]="accountOptions()" [value]="account()" (changed)="account.set($event)" ariaLabel="Account" /> }
      <label class="switch"><input type="checkbox" [checked]="showDups()" (change)="showDups.set(!showDups())" /> {{ phone() ? 'Duplicates' : 'Show duplicates' }}</label>
    </div>
    <div class="phone-filters">
      <input class="search" type="search" placeholder="Search notes" aria-label="Search notes" [value]="searchText()" (input)="onSearch($event)" />
      <div class="pair">
        <app-combo [options]="groupFilterOptions()" [value]="group()" (changed)="group.set($event)" ariaLabel="Group filter" />
        <app-combo [options]="accountOptions()" [value]="account()" (changed)="account.set($event)" ariaLabel="Account" />
      </div>
      <div class="chips">
        <button class="chip unclassified" [class.on]="group() === 'Other'" (click)="toggle('Other')"><span class="dot" [style.--dot]="color('Other')"></span>Unclassified</button>
        <button class="chip" [class.on]="group() === 'Income'" (click)="toggle('Income')">Income</button>
      </div>
    </div>
    </div>
    <div class="chips all">
      @for (g of groups(); track g) {
        <button class="chip" [class.on]="group() === g" (click)="toggle(g)"><span class="dot" [class.hollow]="hollow(g)" [style.--dot]="color(g)"></span>{{ g }}</button>
      }
      <button class="chip unclassified" [class.on]="group() === 'Other'" (click)="toggle('Other')"><span class="dot" [style.--dot]="color('Other')"></span>Unclassified</button>
    </div>

    @if (rows.hasValue()) {
    <div class="summary">
      <div class="stat"><span class="label">Records</span><span class="value">{{ visible().length }}</span></div>
      <div class="stat"><span class="label">Spend</span><span class="value">{{ fmt(totals().spend) }}</span></div>
      <div class="stat"><span class="label">Income</span><span class="value pos">{{ fmt(totals().income) }}</span></div>
      @if (searchText()) { <button class="chip" type="button" [class.on]="allMonths()" [attr.aria-pressed]="allMonths()" (click)="allMonths.set(!allMonths())">All months</button> }
      @if (group() || account() || searchText()) { <button class="link clear" (click)="clear()">Clear filters</button> }
    </div>
    }

    @if (rows.isLoading() && !rows.hasValue()) {
      <div class="skeleton" style="height: 12rem"></div>
    } @else if (!visible().length) {
      <div class="empty scroll"><app-pip scene="no-records" /><strong>No records</strong><span>Nothing matches these filters.</span></div>
    } @else {
      <div class="scroll tall">
        <table class="stack">
          <thead>
            <tr><th>Date</th><th>Note</th><th>Group</th><th class="num">Amount</th><th></th></tr>
          </thead>
          <tbody>
            @for (r of visible(); track r.id) {
              <tr [class.dim]="r.isDup" [class.open]="openId() === r.id" [attr.aria-expanded]="phone() ? openId() === r.id : null" (click)="toggleRow(r.id, $event)">
                <td class="nowrap muted date" data-label="Date">{{ day(r.dateUtc) }}</td>
                <td class="stack-title">
                  <div class="strong">{{ r.note || '—' }}
                    @if (r.isDup) { <span class="badge" [title]="'duplicate of #' + r.dupOf">duplicate</span> }
                  </div>
                  <div class="meta">
                    <span class="muted sm">{{ r.account }}</span>
                    @if (r.category) { <span class="muted sm cat">{{ r.category }}</span> }
                    <span class="muted sm pg"><span class="dot" [class.hollow]="hollow(r.grp)" [style.--dot]="color(r.grp)"></span>{{ r.grp || 'Unclassified' }}</span>
                    @if (phone() && coreLabel(r); as core) { <span class="badge core">Core: {{ core }}</span> }
                  </div>
                </td>
                <td class="gcell" data-label="Group">
                  <app-combo [options]="groupOptions(r)" [value]="r.groupOverride ?? ''" (changed)="setGroup(r, $event || null)" ariaLabel="Group" />
                  @if (r.groupOverride) { <span class="badge">manual</span> }
                  @if (!phone() && coreLabel(r); as core) { <span class="badge core">Core: {{ core }}</span> }
                  <button class="link" (click)="kw.set(kw()?.id === r.id ? null : { id: r.id, keyword: r.note, group: r.grp })">Always</button>
                  @if (kw()?.id === r.id) {
                    <form [class.popover]="!phone()" [class.inline]="phone()" (submit)="addKeyword($event)">
                      <div class="pform">
                        <span>Always classify notes containing</span>
                        <input name="keyword" [value]="kw()!.keyword" required />
                        <span>as</span>
                        <app-combo [options]="ruleGroups()" [value]="kw()!.group" ariaLabel="Group" (changed)="kw.set({ ...kw()!, group: $event })" />
                        <div class="row"><button type="button" class="ghost" (click)="kw.set(null)">Cancel</button><button class="primary">Save rule</button></div>
                      </div>
                    </form>
                  }
                </td>
                <td class="num strong amt" data-label="Amount" [class.pos]="r.type === 'Income'">{{ amount(r) }}</td>
                <td class="nowrap act">
                  @if (r.source === 'manual' || walletDel(r)) {
                    @if (confirmId() === r.id) {
                      <span class="muted sm">{{ walletDel(r) ? 'Delete here and in Wallet?' : 'Delete?' }}</span>
                      <button class="danger" (click)="remove(r)">Yes</button>
                      <button class="ghost" (click)="confirmId.set(null)">No</button>
                    } @else {
                      <button class="icon" [attr.aria-label]="walletDel(r) ? 'Delete here and in Wallet' : 'Delete record'" [title]="walletDel(r) ? 'Delete here and in Wallet' : 'Delete record'" (click)="confirmId.set(r.id)"><app-icon name="trash" [size]="16" /></button>
                    }
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
    @if (phone()) { <button type="button" class="export" [disabled]="!visible().length" (click)="exportCsv()">Export CSV</button> }

    <dialog #dlg (click)="onBackdrop($event)" (close)="closedAdd()">
      <form (submit)="add($event)">
        <div class="dhead">
          <h2>{{ review() ? 'Review' : addLabel() }}@if (said() > 1) { <small class="muted">{{ said() - queue().length }} of {{ said() }}</small> }</h2>
          @if (refresh.voice() && !review()) { <app-mic (heard)="onHeard($event)" /> }
        </div>
        @if (heard(); as h) {
          <p class="hint heard" [hidden]="!!review()">Heard: “{{ h.text }}”@if (byCard()) { <br />Card payments come in by themselves. Adding one here counts it twice. }</p>
          @if (h.other && !review() && !savedOne()) { <button type="button" class="link heard" (click)="onHeard({ text: h.other, other: h.text })">Or was it: “{{ h.other }}”</button> }
        }
        <div class="seg" [hidden]="!!review()" role="group" aria-label="Type">
          <button type="button" [class.on]="type() === 'Expenses'" (click)="type.set('Expenses')">Expense</button>
          <button type="button" [class.on]="type() === 'Income'" (click)="type.set('Income')">Income</button>
        </div>
        <div class="dform" [hidden]="!!review()">
          <label class="field"><span>Amount</span>
            <span class="affix" [attr.data-pre]="currencySymbol()"><input name="amount" appMoney type="text" placeholder="0.00" autofocus required (blur)="amountTouched.set(true)" /></span>
            @if (amountTouched() && !getAmountValue()) { <div class="hint">Enter an amount</div> }
          </label>
          <label class="field"><span>Note</span><input name="note" autocomplete="off" list="note-hints" (change)="suggest(val($event))" (blur)="suggest(val($event))" /></label>
          <datalist id="note-hints">@for (n of noteHints(); track n) { <option [value]="n"></option> }</datalist>
          @if (type() === 'Expenses') {
            <div class="field"><span>Group</span>
              <app-combo [options]="addGroupOptions()" [value]="addGroup()" (changed)="pickedGroup.set($event)" ariaLabel="Group for the new record" />
              @if (pickedGroup() === null && addGroup()) { <div class="hint">Guessed from your past records</div> }
            </div>
          }
          <div class="field"><span>Date and time</span><app-date-time [(value)]="when" /></div>
          @if (refresh.walletAvailable()) {
            <label class="switch"><input type="checkbox" [checked]="toWallet()" (change)="setToWallet($event)" /> Also add to Wallet</label>
          }
          @if (toWallet()) {
            <label class="field"><span>Wallet account</span>
              <app-combo [options]="walletAccountOptions()" [(value)]="walletAcc" ariaLabel="Wallet account" />
            </label>
            <label class="field"><span>Wallet category</span>
              <app-combo [options]="walletCategoryOptions()" [(value)]="walletCat" (changed)="catPicked = true" grouped recentKey="recentWalletCategories" ariaLabel="Wallet category" />
            </label>
          } @else {
            <label class="field"><span>Account</span>
              <app-combo [options]="addAccounts()" [(value)]="addAccount" ariaLabel="Account" />
            </label>
          }
        </div>
        @if (review(); as d) {
          <dl class="review">
            <dt>Type</dt><dd>{{ type() === 'Income' ? 'Income' : 'Expense' }}</dd>
            <dt>Amount</dt><dd>{{ fmt(d.cents) }}</dd>
            <dt>Account</dt><dd>{{ walletAccountOptions(true)[0]?.label }}</dd>
            <dt>Category</dt><dd>{{ walletCategoryLabel() }}</dd>
            @if (type() === 'Expenses') { <dt>Group</dt><dd>{{ addGroup() || 'Auto' }}</dd> }
            <dt>Date</dt><dd>{{ d.date }} {{ d.time }}</dd>
            <dt>Note</dt><dd>{{ d.note || '—' }}</dd>
          </dl>
        }
        <div class="actions">
          @if (review()) {
            <button type="button" (click)="draft.set(null)" [disabled]="busy()">Back</button>
            <button class="primary" [disabled]="busy()">Add to Wallet</button>
          } @else {
            <button type="button" (click)="dlg.close()">Cancel</button>
            @if (queue().length) { <button type="button" (click)="next()">Skip</button> }
            <button class="primary" [disabled]="busy() || !getAmountValue()">{{ toWallet() ? 'Review' : addLabel() }}</button>
          }
        </div>
      </form>
    </dialog>
  `,
  styles: `
    .filters { display: flex; flex-wrap: wrap; gap: var(--sp-3); align-items: center; margin-bottom: var(--sp-3); }
    .search { flex: 1; min-width: 12rem; max-width: 22rem; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-bottom: var(--sp-3); }
    .phone-filters, .pg { display: none; }
    .chip.unclassified:not(.on) { border-style: dashed; }
    .summary { display: flex; gap: var(--sp-4); margin: 0 0 var(--sp-3); }
    .summary .stat { display: flex; flex-direction: column; gap: var(--sp-1); }
    .summary .label { color: var(--muted); font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; }
    .summary .value { font-weight: 700; font-size: var(--fs-lg); color: var(--text); }
    .summary .value.pos { color: var(--good); }
    .sm { font-size: var(--fs-xs); }
    .meta { display: flex; gap: var(--sp-2); align-items: center; margin-top: var(--sp-1); }
    .gcell { position: relative; white-space: nowrap; }
    .badge.core { margin: 0; cursor: default; }
    .popover { white-space: normal; min-width: 18rem; max-width: calc(100vw - 2rem); }
    .pform { display: flex; flex-direction: column; gap: var(--sp-2); font-size: var(--fs-sm); }
    .pform .row { display: flex; justify-content: flex-end; gap: var(--sp-2); }
    .act { text-align: right; }
    .act button { margin-left: var(--sp-1); }
    dialog { overflow: auto; max-height: calc(100dvh - 2rem); }
    dialog .actions { position: sticky; bottom: calc(-1 * var(--sp-5)); margin-bottom: calc(-1 * var(--sp-5)); padding: var(--sp-3) 0 var(--sp-5); background: var(--surface); }
    .dhead { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-3); margin-bottom: var(--sp-3); }
    dialog h2 { margin: 0; }
    dialog h2 small { margin-left: var(--sp-2); }
    .heard { margin: 0 0 var(--sp-3); overflow-wrap: anywhere; }
    .link.heard { min-height: 44px; text-align: left; white-space: normal; }
    .dform { display: flex; flex-direction: column; gap: var(--sp-3); margin-top: var(--sp-4); }
    .dform .affix input { width: 100%; text-align: left; }
    .dform .affix { display: flex; }
    [hidden] { display: none !important; }
    .review { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-2) var(--sp-4); margin: var(--sp-4) 0 0; }
    .review dt { color: var(--muted); }
    .review dd { margin: 0; overflow-wrap: anywhere; }
    .field input:not([type='checkbox']), .field select { width: 100%; }
    .hint { color: var(--muted); font-size: var(--fs-sm); margin-top: var(--sp-1); }
    /* a phone on its side: the amount matters more than changing the group, and the page scrolls, not the table */
    @media (min-width: 641px) and (max-height: 500px) and (orientation: landscape) {
      .stack :is(th, td):nth-child(3) { display: none; }
      .meta .pg { display: inline-flex; align-items: center; gap: var(--sp-1); }
      .scroll.tall { max-height: none; }
    }
    @media (max-width: 640px) {
      /* toolbar: the header, filters and phone filters flow as one wrapping row set */
      .top { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; margin-bottom: var(--sp-2); }
      .top .page-head, .top .actions, .filters, .phone-filters { display: contents; }
      app-place, .scene-wait { flex: 1 0 100%; margin: 0; }
      app-month-picker { order: 1; flex: 1; }
      app-month-picker ::ng-deep .mp { display: flex; }
      app-month-picker ::ng-deep .lbl { flex: 1; min-width: 0; }
      .add { order: 2; }
      .phone-filters .search { order: 3; flex: 1 0 100%; }
      .pair { order: 4; flex: 1 0 100%; display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); }
      .pair app-combo { display: block; }
      .phone-filters .chips { order: 5; margin: 0; gap: var(--sp-1); }
      .phone-filters .chip { padding-inline: var(--sp-2); }
      .phone-filters .chip .dot { display: none; }
      .top .switch { order: 6; margin-left: auto; gap: var(--sp-1); }
      .chips.all, .search.desk { display: none; }
      .summary { flex-wrap: wrap; justify-content: space-between; gap: var(--sp-2); margin-bottom: var(--sp-2); }
      .summary .value { font-size: var(--fs); overflow-wrap: anywhere; }
      .summary .clear { flex-basis: 100%; text-align: left; }
      .search { min-width: 0; max-width: none; }
      /* one list card, two lines per record; tap shows category, group and delete controls */
      table.stack { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r); box-shadow: var(--shadow); }
      .stack tr { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-content: center; column-gap: var(--sp-2); min-height: 44px; margin: 0; border: 0; border-radius: 0; background: none; padding-inline: var(--sp-2); }
      .stack tr + tr { border-top: 1px dashed var(--border); }
      .stack td { width: auto; padding: 0; }
      .stack td.stack-title { display: contents; }
      .stack-title > .strong { grid-area: 1 / 1 / auto / 3; text-align: left; overflow-wrap: anywhere; }
      .stack td.amt { grid-area: 1 / 3; align-items: flex-start; }
      .stack td.date { grid-area: 2 / 1; align-self: baseline; font-size: var(--fs-xs); }
      .stack td.date::before, .stack td.amt::before { content: none; }
      .meta { gap: 0 var(--sp-2); grid-area: 2 / 2 / auto / -1; align-self: baseline; flex-wrap: wrap; row-gap: 0; margin: 0; font-weight: 400; text-align: left; }
      .cat { display: none; }
      .open .cat { display: inline; }
      /* closed rows stay two lines: a long group name is cut, the open row shows it whole */
      tr:not(.open) .meta:not(:has(.badge)) { flex-wrap: nowrap; }
      tr:not(.open) .meta > span { white-space: nowrap; }
      tr:not(.open) .pg { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
      tr:not(.open) .pg .dot { margin-right: var(--sp-1); }
      .pg { display: inline-flex; align-items: center; gap: var(--sp-1); }
      .pg .dot { width: 8px; height: 8px; }
      .stack td.gcell, .stack td.act { display: none; grid-column: 1 / -1; }
      .stack tr.open td.gcell, .stack tr.open td.act { display: flex; }
      .stack td.gcell::before { content: none; }
      .stack .gcell > app-combo { flex: 1; width: auto; min-width: 0; }
      .gcell { flex-wrap: wrap; justify-content: flex-start; }
      .stack td.act { justify-content: flex-end; flex-wrap: wrap; }
      .act button.icon { min-width: 44px; min-height: 44px; }
      .inline { flex: 1 0 100%; text-align: left; white-space: normal; margin-top: var(--sp-1); }
      .export { width: 100%; margin-top: var(--sp-3); }
    }
  `,
})
export class Records {
  private api = inject(Api);
  private toast = inject(Toast);
  protected refresh = inject(Refresh);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private location = inject(Location);
  protected fmt = fmt;
  protected currencySymbol = currencySymbol;
  protected val = val;
  protected phone = phone;
  protected openId = signal<number | null>(null);
  protected toggleRow(id: number, e: Event) {
    if (!phone() || (e.target as Element).closest('.gcell, .act')) return;
    this.openId.update((v) => (v === id ? null : id));
  }
  protected color = groupColor;
  protected hollow = (g: string) => HOLLOW.has(g);
  protected day = dayLabel;
  private mic = viewChild(Mic);
  protected dialogEl = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

  protected month = signal(currentMonth());
  protected group = signal('');
  protected account = signal('');
  protected search = signal('');
  protected searchText = signal('');
  protected showDups = signal(false);
  protected allMonths = signal(false);
  protected kw = signal<{ id: number; keyword: string; group: string } | null>(null);
  protected confirmId = signal<number | null>(null);
  protected type = signal<'Expenses' | 'Income'>('Expenses');
  protected when = signal(athensNow());
  protected addLabel = computed(() => (this.type() === 'Income' ? 'Add income' : 'Add expense'));
  protected busy = signal(false);
  private savedToWallet = signal(this.readAddToWallet());
  /** Wallet writes require confirmed non-demo EUR metadata; keep saved preference for normal mode. */
  protected toWallet = computed(() => this.refresh.walletAvailable() && this.savedToWallet());
  protected walletAcc = signal<string | null>(null);
  protected walletCat = signal<string | null>('');
  /** Account asked for by the link that opened the form; its Wallet twin may not be loaded yet. */
  private wantedAccount = signal<string | null>(null);
  protected draft = signal<{ cents: number; date: string; time: string; note: string } | null>(null);
  protected review = computed(() => this.toWallet() ? this.draft() : null);
  protected amountTouched = signal(false);
  /** What the microphone heard, how many costs were in it, and the ones still to be checked. */
  protected heard = signal<{ text: string; other?: string } | null>(null);
  /** One of them is saved or skipped, so starting over would add it again. */
  protected savedOne = computed(() => this.said() > 1 && this.queue().length < this.said() - 1);
  protected said = signal(0);
  protected queue = signal<Prefill[]>([]);
  protected byCard = computed(() => /(^|[^\p{L}])(card|κάρτα|καρτα)(?!\p{L})/iu.test(this.heard()?.text ?? ''));
  private timer?: ReturnType<typeof setTimeout>;
  private guess = signal<{ group: string | null; category: string | null; name?: string } | null>(null);
  private askedNote = '';
  private guessSeq = 0;
  /** null until the user picks; '' is a deliberate Auto. */
  protected pickedGroup = signal<string | null>(null);
  protected catPicked = false;

  protected meta = live({ loader: () => this.api.meta() });
  protected accounts = live({ loader: () => this.api.accounts() });
  protected categories = resource({ params: () => this.refresh.walletAvailable() ? true : undefined, loader: () => this.api.walletCategories() });
  protected rows = live({
    // ponytail: all-months search loads every record and filters here; add a server note filter with a limit if it gets slow
    params: computed(() => ({ month: this.allMonths() && this.search() ? '' : this.month(), group: this.group(), account: this.account() })),
    loader: ({ params }) => this.api.records(params),
  });

  private config = live({ loader: () => this.api.shownConfig() });
  private configGroups = computed(() => (this.config.hasValue() ? this.config.value()!.wallet.groups : []));
  protected coreLabel = (r: Row) =>
    r.coreKey && this.config.hasValue() ? this.config.value()!.coreExpenses?.find((l) => l.key === r.coreKey)?.label : undefined;
  protected addGroupOptions = computed<ComboOption[]>(() => [
    { value: '', label: 'Auto' },
    ...this.configGroups().map((g) => ({ value: g, label: g, ...groupDot(g) })),
  ]);
  protected addGroup = computed(() => {
    const guessed = this.guess()?.group;
    return this.pickedGroup() ?? (guessed && this.configGroups().includes(guessed) ? guessed : '');
  });
  protected groups = computed(() => (this.meta.value()?.groups ?? []).filter((g) => g !== 'Other'));
  protected addAccount = signal<string | null>('Manual');
  protected addAccounts = computed<ComboOption[]>(() =>
    ['Manual', ...(this.meta.value()?.accounts ?? []).filter((a) => a !== 'Manual')].map((a) => ({ value: a, label: a })));
  // Wallet writes only support EUR databases/accounts. `selectedOnly` returns the chosen account (review step).
  protected walletAccountOptions = (selectedOnly = false): ComboOption[] =>
    (this.refresh.walletAvailable() ? this.accounts.value() ?? [] : [])
      .filter((a) => a.currency === 'EUR' && !a.id.startsWith('local:') && (!selectedOnly || a.id === this.walletAcc()))
      .map((a) => ({ value: a.id, label: a.name, hint: a.balanceCents == null ? '' : fmt(a.balanceCents) }));
  protected walletCategoryOptions = computed<ComboOption[]>(() => [
    { value: '', label: 'No category' },
    ...(this.refresh.walletAvailable() ? this.categories.value() ?? [] : [])
      .map((c) => {
        const group = c.parent || 'Other';
        const top = !c.parent || c.name === c.parent;
        return { value: c.id, label: top ? `${c.name} (general)` : c.name, group, top };
      })
      .sort((a, b) => Number(b.top) - Number(a.top))
      .map(({ top, ...o }) => o),
  ]);
  protected walletCategoryLabel = () => this.walletCategoryOptions().find((o) => o.value === this.walletCat())?.label ?? 'No category';
  protected ruleGroups = computed<ComboOption[]>(() => (this.meta.value()?.groups ?? []).map((g) => ({ value: g, label: g, ...groupDot(g) })));
  protected visible = computed(() => {
    const q = this.search().trim().toLowerCase();
    return (this.rows.value() ?? []).filter((r) => (this.showDups() || !r.isDup) && (!q || r.note.toLowerCase().includes(q)));
  });
  /** Most used notes of the loaded rows, offered when adding a record. */
  protected noteHints = computed(() => {
    const n = new Map<string, number>();
    for (const r of this.rows.value() ?? []) if (r.note) n.set(r.note, (n.get(r.note) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([note]) => note);
  });
  private filtered = computed(() => !!(this.searchText() || this.group() || this.account()));
  protected sceneSoon = computed(() => !this.filtered() && this.rows.status() === 'loading');
  protected scene = computed(() => {
    if (this.filtered() || !this.rows.hasValue()) return null;
    return recordsPlace(this.rows.value()!.filter((r) => !r.isDup), this.month());
  });
  protected totals = computed(() => {
    let spend = 0, income = 0;
    for (const r of this.visible()) {
      if (r.isDup) continue;
      if (r.type === 'Income') income += r.amountCents;
      else if (r.type === 'Expenses') spend -= r.amountCents;
    }
    return { spend, income };
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    effect(() => {
      this.month();
      this.confirmId.set(null);
      this.kw.set(null);
    });
    const q = this.route.snapshot.queryParamMap;
    if (q.get('month')) this.month.set(q.get('month')!);
    if (q.get('group')) this.group.set(q.get('group')!);
    if (q.get('account')) this.account.set(q.get('account')!);
    // a signal, not the snapshot: the tab bar's add button also fires while Records is already open
    const add = toSignal(this.route.queryParamMap.pipe(map((p) => p.get('add'))));
    effect(() => {
      if (add() === '1') {
        // read once: the replacing navigation below drops the state, so a reload or reopen starts empty
        const state = this.location.getState() as { entry?: Prefill; account?: string } | null;
        this.openAdd(state?.entry, state?.account);
        this.router.navigate([], { queryParams: { add: null }, queryParamsHandling: 'merge', replaceUrl: true });
      }
    });
    effect(() => {
      const hit = this.walletAccountOptions().find((o) => o.label === this.wantedAccount());
      if (!hit) return;
      this.walletAcc.set(hit.value);
      this.wantedAccount.set(null);
    });
    effect(() => {
      const name = this.type() === 'Expenses' ? this.guess()?.category : null;
      const cats = this.categories.hasValue() ? this.categories.value()! : [];
      if (!this.catPicked) this.walletCat.set(cats.find((c) => c.name === name)?.id ?? '');
    });
  }

  protected async suggest(text: string) {
    const note = text.trim();
    if (note === this.askedNote) return;
    this.askedNote = note;
    const seq = ++this.guessSeq;
    this.guess.set(null);
    if (!note) return;
    // only a guess: without one the fields simply stay on Auto
    const guess = await this.api.suggest(note).catch(() => null);
    if (seq !== this.guessSeq) return;
    this.guess.set(guess);
    // said, not typed: the spelling is the model's, so the one from past records is better
    const field = this.dialogEl().nativeElement.querySelector<HTMLInputElement>('input[name="note"]');
    if (!this.heard() || !guess?.name || field?.value.trim() !== note) return;
    field.value = this.askedNote = guess.name;
  }

  protected walletDel = (r: Row) => !!r.createdInApp && this.refresh.demo() === false;
  protected amount = (r: Row) => (r.type === 'Income' ? '+' + fmt(Math.abs(r.amountCents)) : '−' + fmt(Math.abs(r.amountCents)));
  protected getAmountValue = () => {
    const input = this.dialogEl().nativeElement.querySelector('input[name="amount"]') as HTMLInputElement | null;
    if (!input) return 0;
    const cents = parseMoney(input.value ?? '');
    return cents !== null && cents > 0 ? cents : 0;
  };
  protected groupsFor = (r: Row) => {
    const g = this.meta.value()?.groups ?? [];
    const o = r.groupOverride;
    return !o || g.includes(o) ? g : [o, ...g];
  };
  protected accountOptions = computed<ComboOption[]>(() => [
    { value: '', label: 'All accounts' },
    ...(this.meta.value()?.accounts ?? []).map((a) => ({ value: a, label: a })),
  ]);
  protected groupOptions = (r: Row): ComboOption[] => [
    { value: '', label: r.groupOverride ? 'Auto (computed)' : `Auto (${r.grp})`, ...(r.groupOverride ? {} : groupDot(r.grp)) },
    ...this.groupsFor(r).map((g) => ({ value: g, label: g, ...groupDot(g) })),
  ];
  protected groupFilterOptions = computed<ComboOption[]>(() => [
    { value: '', label: 'All groups' },
    { value: 'Other', label: 'Unclassified', ...groupDot('Other') },
    ...this.groups().map((g) => ({ value: g, label: g, ...groupDot(g) })),
  ]);
  protected clear() {
    clearTimeout(this.timer);
    this.group.set('');
    this.account.set('');
    this.allMonths.set(false);
    this.search.set('');
    this.searchText.set('');
  }
  protected toggle = (g: string) => this.group.set(this.group() === g ? '' : g);

  protected onSearch(e: Event) {
    clearTimeout(this.timer);
    const v = val(e);
    this.searchText.set(v);
    this.timer = setTimeout(() => this.search.set(v), 200);
  }

  private async run(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
    } catch (e) {
      this.toast.show(errMsg(e), 'err');
      return false;
    }
    this.toast.show(ok);
    this.refresh.tick.update((n) => n + 1);
    return true;
  }

  protected onHeard(heard: { text: string; other?: string }) {
    const { text } = heard;
    const entries = parseSpoken(text, athensDay());
    this.heard.set(heard);
    this.said.set(entries.length);
    this.queue.set(entries);
    if (entries.length) return this.next();
    this.fill();
    const note = this.dialogEl().nativeElement.querySelector<HTMLInputElement>('input[name="note"]')!;
    note.value = text;
    void this.suggest(text);
  }

  /** The next cost that was said, in the same form: each one is looked at before it is saved. */
  protected next() {
    const [entry, ...rest] = this.queue();
    this.queue.set(rest);
    // cash, since cards arrive from the bank
    this.fill(entry, this.meta.value()?.accounts.includes('Cash') ? 'Cash' : undefined);
  }

  protected openAdd(entry?: Prefill, account?: string) {
    this.heard.set(null);
    this.said.set(0);
    this.queue.set([]);
    this.fill(entry, account);
    this.dialogEl().nativeElement.showModal();
  }

  private fill(entry?: Prefill, account?: string) {
    this.askedNote = '';
    this.guessSeq++;
    this.guess.set(null);
    this.pickedGroup.set(null);
    this.catPicked = false;
    this.when.set(athensNow());
    this.type.set('Expenses');
    this.addAccount.set(account ?? 'Manual');
    this.wantedAccount.set(account ?? null);
    this.draft.set(null);
    this.walletCat.set('');
    this.walletAcc.set(this.walletAccountOptions()[0]?.value ?? null);
    this.amountTouched.set(false);
    const form = this.dialogEl().nativeElement.querySelector('form')!;
    // not reset(): it would also blank the time field, whose value has not changed
    for (const name of ['amount', 'note']) (form.elements.namedItem(name) as HTMLInputElement).value = '';
    if (entry) {
      const amount = form.elements.namedItem('amount') as HTMLInputElement;
      amount.value = (entry.cents / 100).toFixed(2);
      // the template reads the amount from the DOM; an input event makes it look again
      amount.dispatchEvent(new Event('input'));
      (form.elements.namedItem('note') as HTMLInputElement).value = entry.note;
      if (entry.when || entry.day !== athensDay()) this.when.set(entry.when ?? `${entry.day}T12:00`);
      void this.suggest(entry.note);
    }
  }

  protected setToWallet(e: Event) {
    const on = (e.target as HTMLInputElement).checked;
    this.savedToWallet.set(on);
    try { localStorage.setItem(storageKey('addToWallet'), on ? '1' : '0'); } catch { /* preference remains for this session */ }
  }

  private readAddToWallet() {
    try { return localStorage.getItem(storageKey('addToWallet')) === '1'; } catch { return false; }
  }

  /** The screen the add form was opened from, when that is not Records: closing the form goes back there. */
  private elsewhere = !!inject(Router).currentNavigation()?.previousNavigation && this.route.snapshot.queryParamMap.get('add') === '1';
  protected closedAdd() {
    this.queue.set([]);
    this.mic()?.cancel();
    if (!this.elsewhere) return;
    this.elsewhere = false;
    this.location.back();
  }

  protected onBackdrop(e: MouseEvent) {
    if (e.target === this.dialogEl().nativeElement) this.dialogEl().nativeElement.close();
  }

  protected async add(e: Event) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target as HTMLFormElement)) as Record<string, string>;
    const cents = parseMoney(f['amount'] ?? '');
    if (cents === null || cents <= 0) return void this.toast.show('Enter a positive amount', 'err');
    const wallet = this.toWallet();
    if (wallet && !this.walletAcc()) return void this.toast.show('Pick a Wallet account', 'err');
    if (wallet && !this.draft()) return void this.draft.set({ cents, date: this.when().slice(0, 10), time: this.when().slice(11), note: (f['note'] ?? '').trim() });
    this.busy.set(true);
    const group = this.type() === 'Expenses' ? this.addGroup() : '';
    let groupFailed = false;
    const done = await this.run(
      async () => {
        const row = await this.api.addRecord({
          date: this.when(), amount: String(cents / 100), note: f['note'] ?? '', type: this.type(), account: this.addAccount() ?? 'Manual',
          ...(wallet ? { toWallet: true, accountId: this.walletAcc()!, categoryId: this.walletCat() ?? '' } : {}),
        });
        // the record exists from here on, so a failure must not look like a failed add and invite a retry
        if (group && row.grp !== group) await this.api.setGroup(row.id, group).catch(() => (groupFailed = true));
      },
      wallet ? 'Added to Wallet' : 'Record added',
    );
    this.busy.set(false);
    if (!done) return;
    if (groupFailed) this.toast.show('Record added, but the group was not set', 'err');
    navigator.vibrate?.(10);
    if (this.queue().length) return this.next();
    this.dialogEl().nativeElement.close();
  }

  /** The rows on screen as a file; payee is never part of a row. */
  protected exportCsv() {
    // leading ' stops spreadsheets running a bank note that starts with = + - @ as a formula
    const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? "'" + v : v).replace(/"/g, '""')}"`;
    const lines = this.visible().map((r) =>
      [athensDay(r.dateUtc), r.note, r.grp, r.account, r.category, r.type, r.isDup ? 'duplicate' : ''].map(cell).join(',') + ',' + (r.amountCents / 100).toFixed(2));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['date,note,group,account,category,type,flag,amount\n' + lines.join('\n')], { type: 'text/csv' }));
    a.download = `records-${this.allMonths() && this.search() ? 'all' : this.month()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  protected setGroup = (r: Row, g: string | null) => this.run(() => this.api.setGroup(r.id, g), g ? `Moved to ${g}` : 'Group set to auto');

  protected async remove(r: Row) {
    this.confirmId.set(null);
    const wallet = this.walletDel(r);
    await this.run(() => this.api.deleteRecord(r.id, wallet), wallet ? 'Deleted here and in Wallet' : 'Record deleted');
  }

  protected async addKeyword(e: Event) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const keyword = String(f.get('keyword')).trim();
    const group = this.kw()!.group;
    if (await this.run(() => this.api.addKeyword(keyword, group), `Rule saved: "${keyword}" → ${group}`)) this.kw.set(null);
  }
}
