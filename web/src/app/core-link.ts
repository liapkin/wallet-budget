import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, output, signal, viewChild } from '@angular/core';
import { athensDay } from '../../../shared/src/month.ts';
import { Api, type CoreCandidates, type Row } from './api';
import { fmt, groupColor, HOLLOW, isoDay, monthLabel, val } from './format';
import { Pip } from './ui/pip';
import { Toast } from './ui/toast';
import { hidden } from './ui/privacy';

export type CoreLine = { key: string; label: string; wallet: boolean; plan: number };
type SectionId = 'linked' | 'fed' | 'suggested' | 'others';

const PAGE = 20;
const errMsg = (e: any, fallback: string) => e?.error?.error ?? fallback;

/** The transactions that make up one core line in one month. */
@Component({
  selector: 'app-core-link',
  imports: [Pip],
  template: `
    <dialog #dlg aria-labelledby="core-link-title" (close)="closed.emit()" (click)="$event.target === dlg && dlg.close()">
      <h2 #title id="core-link-title" tabindex="-1">{{ line().label }}, {{ monthLabel(month()) }}</h2>
      <p class="total"><strong [class.err]="(actual() ?? 0) > line().plan">{{ fmt(actual() ?? 0) }}</strong>&ngsp;<span class="muted">of {{ fmt(line().plan) }}</span></p>
      <p class="muted help">
        @if (line().wallet) { A linked transaction counts here and nowhere else. }
        @else { Linked transactions replace the fixed amount, and count nowhere else. }
      </p>
      @if (replaced()) { <p class="muted help replaced">{{ fmt(typedCents()!) }} typed by hand is not counted while transactions are linked.</p> }

      @if (double(); as d) {
        <div class="notice" [class.twice]="d.twice" role="status">
          <span>You also typed {{ fmt(typedCents()!) }} of cash for this month, {{ d.twice ? 'the same as the linked transactions, so it is probably counted twice.' : 'so it is counted on top.' }}</span>
          <button type="button" [class.primary]="d.twice" [disabled]="busy()" (click)="clearTyped()">Clear typed amount</button>
        </div>
      }

      @if (failed()) {
        <p class="err">{{ failed() }} <button type="button" (click)="load()">Retry</button></p>
      } @else if (!data()) {
        <div class="skeleton" style="height: 8rem"></div>
      } @else if (!sections().length) {
        <div class="empty"><app-pip scene="no-records" /><strong>No transactions to link</strong><span>Nothing in {{ monthLabel(month()) }} can count here.</span></div>
      }
      @for (s of sections(); track s.id) {
        <section [attr.data-s]="s.id">
          <h3>{{ s.title }}</h3>
          @if (s.id === 'others') {
            <input type="search" class="filter" aria-label="Filter other transactions" placeholder="Filter by note, group or amount" [value]="query()" (input)="filter($event)" />
          }
          <ul>
            @for (r of s.rows; track r.id) {
              <li>
                <div class="what">
                  <span class="note">{{ r.note || r.category || 'No note' }}</span>
                  <small class="muted"><span>{{ day(r) }}</span><span class="grp"><span class="dot" [class.hollow]="hollow(r.grp)" [style.--dot]="color(r.grp)"></span>{{ r.grp }}</span></small>
                </div>
                <span class="num">{{ fmt(-r.amountCents) }}</span>
                @if (s.action) {
                  <button type="button" class="act" [disabled]="busy()" [attr.aria-label]="s.action + ' ' + (r.note || r.category || 'transaction') + ', ' + day(r)" (click)="toggle(r, s.id)">{{ s.action }}</button>
                }
              </li>
            } @empty {
              <li class="muted">No matches</li>
            }
          </ul>
          @if (s.more) { <button type="button" class="more" (click)="limit.set(limit() + page)">Show more</button> }
        </section>
      }
      <div class="actions"><button type="button" (click)="dlg.close()">Close</button></div>
    </dialog>
  `,
  styles: `
    dialog { overflow: auto; max-height: calc(100dvh - 2rem); }
    @media (min-width: 641px) { dialog { width: min(32rem, calc(100vw - 2rem)); } }
    h2 { margin: 0; overflow-wrap: anywhere; }
    .total { margin: var(--sp-2) 0 0; font-size: var(--fs-lg); }
    .help { margin: var(--sp-1) 0 0; font-size: var(--fs-sm); }
    .notice { display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-2); margin-top: var(--sp-3); padding: var(--sp-3); border: 1px solid var(--border); border-radius: var(--r); }
    .notice.twice { border-color: var(--warn); background: var(--warn-bg); }
    .filter { width: 100%; }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-2) 0; border-bottom: 1px dashed var(--border); }
    .what { flex: 1; min-width: 0; }
    .note { display: block; font-weight: 600; overflow-wrap: anywhere; }
    small { display: flex; flex-wrap: wrap; gap: 0 var(--sp-3); }
    .grp { display: inline-flex; align-items: center; gap: var(--sp-1); }
    .act { min-width: 4.5rem; min-height: 44px; }
    .more { margin-top: var(--sp-2); width: 100%; }
    .actions { position: sticky; bottom: calc(-1 * var(--sp-5)); margin: var(--sp-4) -3px calc(-1 * var(--sp-5)); padding: var(--sp-3) 3px var(--sp-5); background: var(--surface); }
  `,
})
export class CoreLink {
  line = input.required<CoreLine>();
  month = input.required<string>();
  /** The line's total for the month, as its card shows it. */
  actual = input<number | null>(null);
  typedCents = input<number | undefined>(undefined);
  closed = output<void>();
  changed = output<void>();

  private api = inject(Api);
  private toast = inject(Toast);
  private injector = inject(Injector);
  private dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  private title = viewChild.required<ElementRef<HTMLElement>>('title');

  protected fmt = fmt;
  protected monthLabel = monthLabel;
  protected color = groupColor;
  protected hollow = (g: string) => HOLLOW.has(g);
  protected day = (r: Row) => isoDay(athensDay(r.dateUtc));
  protected page = PAGE;
  protected data = signal<CoreCandidates | null>(null);
  protected failed = signal('');
  protected busy = signal(false);
  protected query = signal('');
  protected limit = signal(PAGE);

  private matches = computed(() => {
    const rows = this.data()?.others ?? [];
    const q = this.query().trim().toLowerCase();
    if (!q) return rows;
    // while amounts are hidden, matching on them would give them away
    const amount = hidden() ? '' : q.replace(',', '.');
    return rows.filter((r) => r.note.toLowerCase().includes(q) || r.grp.toLowerCase().includes(q)
      || (!!amount && (-r.amountCents / 100).toFixed(2).includes(amount)));
  });

  protected sections = computed(() => {
    const d = this.data();
    if (!d) return [];
    const fed = d.fed ?? [];
    const matches = this.matches();
    const all: { id: SectionId; title: string; action: string; rows: Row[]; total: number; more?: boolean }[] = [
      { id: 'linked', title: 'Linked', action: 'Unlink', rows: d.linked, total: d.linked.length },
      { id: 'fed', title: 'From ' + [...new Set(fed.map((r) => r.grp))].join(', '), action: '', rows: fed, total: fed.length },
      { id: 'suggested', title: 'Suggested', action: 'Link', rows: d.suggested, total: d.suggested.length },
      { id: 'others', title: 'Other transactions', action: 'Link', rows: matches.slice(0, this.limit()), total: d.others.length, more: matches.length > this.limit() },
    ];
    return all.filter((s) => s.total);
  });

  protected replaced = computed(() => !this.line().wallet && !!this.typedCents() && !!this.data()?.linked.length);
  /** Set when typed cash on a fed line is added on top of linked transactions. */
  protected double = computed(() => {
    const linked = this.data()?.linked ?? [];
    const typed = this.typedCents() ?? 0;
    return this.line().wallet && typed > 0 && linked.length ? { twice: typed === -linked.reduce((s, r) => s + r.amountCents, 0) } : null;
  });

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      void this.load();
    });
  }

  protected async load() {
    this.failed.set('');
    try {
      this.data.set(await this.api.coreCandidates(this.month(), this.line().key));
    } catch (e) {
      this.failed.set(errMsg(e, 'Load failed'));
      this.toast.show(this.failed(), 'err');
    }
  }

  protected filter(e: Event) {
    this.query.set(val(e));
    this.limit.set(PAGE);
  }

  protected toggle(r: Row, section: SectionId) {
    const at = this.data()![section]!.indexOf(r);
    return this.save(() => this.api.setCore(r.id, section === 'linked' ? null : this.line().key), section, at);
  }

  protected clearTyped = () => this.save(() => this.api.setActual(this.month(), this.line().key, null));

  private async save(write: () => Promise<unknown>, section?: SectionId, at = 0) {
    this.busy.set(true);
    try {
      await write();
      this.changed.emit();
      await this.load();
    } catch (e) {
      this.toast.show(errMsg(e, 'Save failed'), 'err');
    }
    this.busy.set(false);
    // the pressed button is gone or was disabled: go to the one now in its place, else the heading
    afterNextRender(() => {
      const buttons = section ? this.dialog().nativeElement.querySelectorAll<HTMLButtonElement>(`[data-s="${section}"] .act`) : [];
      (buttons[Math.min(at, buttons.length - 1)] ?? this.title().nativeElement).focus();
    }, { injector: this.injector });
  }
}
