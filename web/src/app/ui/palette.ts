import { Component, computed, ElementRef, HostListener, inject, resource, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../api';
import { athensDay } from '../../../../shared/src/month.ts';
import { parseEntry } from '../../../../shared/src/quick-entry.ts';
import { fmt, groupColor, HOLLOW } from '../format';
import { NAV } from '../nav';
import { Icon, IconName } from './icons';
import { hidden, togglePrivacy } from './privacy';
import { Refresh } from './refresh';
import { cycleTheme, theme } from './theme';

type Entry = { label: string; kind: 'Action' | 'Screen' | 'Group'; icon?: IconName; run: () => unknown };

/** Every typed word must be a substring of the label; labels starting with the query come first. */
export function matchEntries<T extends { label: string }>(entries: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  const prefix = (e: T) => Number(e.label.toLowerCase().startsWith(words.join(' ')));
  return entries.filter((e) => words.every((w) => e.label.toLowerCase().includes(w))).sort((a, b) => prefix(b) - prefix(a));
}

function dayWord(day: string, today: string): string {
  if (day === today) return 'today';
  if (day === new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10)) return 'yesterday';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .formatToParts(new Date(day)).map((x) => [x.type, x.value]));
  const year = day.slice(0, 4) === today.slice(0, 4) ? '' : ' ' + day.slice(0, 4);
  return `${p['weekday']} ${p['day']} ${p['month']}${year}`;
}

/** `<app-palette />`: Ctrl/Cmd+K search over screens, spending groups and actions. */
@Component({
  selector: 'app-palette',
  imports: [Icon],
  template: `
    <dialog #dialog aria-label="Search" (close)="open.set(false)" (click)="$event.target === dialog && dialog.close()">
      <div class="box">
        <input #input type="text" role="combobox" aria-label="Search" aria-controls="palette-list" aria-autocomplete="list" [attr.aria-expanded]="open()"
          [attr.aria-activedescendant]="results().length ? 'palette-' + active() : null" placeholder="Search, or type coffee 3.50" autocomplete="off" spellcheck="false" enterkeyhint="go"
          (input)="query.set(input.value); select(0)" (keydown)="onKey($event)" />
        <ul id="palette-list" role="listbox" aria-label="Results">
          @for (e of results(); track e.kind + e.label; let i = $index) {
            <li role="option" [id]="'palette-' + i" [attr.aria-selected]="i === active()" (mousemove)="active.set(i)" (mousedown)="$event.preventDefault()" (click)="run(e)">
              <span class="lead" aria-hidden="true">
                @if (e.icon) { <app-icon [name]="e.icon" /> } @else { <span class="dot" [class.hollow]="hollow.has(e.label)" [style.--dot]="color(e.label)"></span> }
              </span>
              <span class="label">{{ e.label }}</span>
              <span class="kind muted">{{ e.kind }}</span>
            </li>
          }
        </ul>
        @if (open() && !results().length) { <p class="none muted" role="status">No matches</p> }
      </div>
    </dialog>
  `,
  styles: `
    dialog { padding: 0; }
    .box { display: flex; flex-direction: column; gap: var(--sp-2); padding: var(--sp-3); max-height: inherit; height: 100%; }
    input { width: 100%; flex: none; }
    ul { list-style: none; margin: 0; padding: 0; overflow-y: auto; overscroll-behavior: contain; min-height: 0; }
    li { display: flex; align-items: center; gap: var(--sp-3); min-height: 44px; padding: var(--sp-1) var(--sp-2); border-radius: var(--r-sm); cursor: pointer; }
    li[aria-selected='true'] { background: var(--accent-soft); }
    .lead { display: grid; place-items: center; width: 16px; flex: none; }
    .label { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .kind { font-size: var(--fs-xs); }
    .none { margin: 0; padding: var(--sp-4); text-align: center; }
    @media (min-width: 641px) {
      dialog:is(dialog) { width: min(34rem, calc(100vw - 2rem)); max-width: none; margin: 12vh auto auto; }
      ul { max-height: min(26rem, 60vh); }
    }
    /* fixed height keeps the input above the on-screen keyboard while results shrink */
    @media (max-width: 640px) {
      dialog[open] { display: flex; flex-direction: column; height: 75dvh; overflow: hidden; }
      dialog::before { flex: none; margin: var(--sp-2) auto 0; }
      .box { flex: 1; min-height: 0; }
    }
  `,
})
export class Palette {
  private api = inject(Api);
  private router = inject(Router);
  private refresh = inject(Refresh);
  private dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private input = viewChild.required<ElementRef<HTMLInputElement>>('input');
  protected open = signal(false);
  protected query = signal('');
  protected active = signal(0);
  protected color = groupColor;
  protected hollow = HOLLOW;

  private groups = resource({
    params: () => (this.open() ? this.refresh.tick() : undefined),
    loader: async () => {
      const [meta, config] = await Promise.all([this.api.meta(), this.api.config()]);
      const skip = new Set([...meta.excludedGroups, ...config.wallet.incomeGroups]);
      return meta.groups.filter((g) => !skip.has(g));
    },
  });

  protected results = computed<Entry[]>(() => {
    if (!this.open()) return [];
    const go = (commands: string[], queryParams?: Record<string, unknown>) => () => this.router.navigate(commands, { queryParams });
    const actions: Entry[] = [
      { label: 'Add expense', kind: 'Action', icon: 'plus', run: go(['/records'], { add: 1 }) },
      { label: 'Can I afford it?', kind: 'Action', icon: 'coin', run: go(['/forecast'], { afford: 1 }) },
      { label: 'Switch theme', kind: 'Action', icon: theme() === 'light' ? 'moon' : 'sun', run: cycleTheme },
      { label: hidden() ? 'Show amounts' : 'Hide amounts', kind: 'Action', icon: hidden() ? 'eye' : 'eyeOff', run: togglePrivacy },
    ];
    if (this.refresh.walletAvailable() && !this.refresh.syncing()) {
      actions.push({ label: 'Fetch from Wallet', kind: 'Action', icon: 'refresh', run: () => this.refresh.fetchWallet() });
    }
    const screens: Entry[] = NAV.flatMap((g) => g.items).map((i) => ({ label: i.label, kind: 'Screen', icon: i.icon, run: go(['/' + i.path]) }));
    const groups: Entry[] = !this.query().trim() || !this.groups.hasValue() ? []
      : this.groups.value()!.map((g) => ({ label: g, kind: 'Group', run: go(['/analysis', g]) }));
    const found = matchEntries([...actions, ...screens, ...groups], this.query());
    const today = athensDay();
    const entry = parseEntry(this.query(), today);
    if (!entry) return found;
    // router state, not the URL: a note and an amount must not end up in history or logs
    const add: Entry = {
      label: `Add expense: ${entry.note}, ${fmt(entry.cents)}, ${dayWord(entry.day, today)}`, kind: 'Action', icon: 'plus',
      run: () => this.router.navigate(['/records'], { queryParams: { add: 1 }, state: { entry } }),
    };
    return [add, ...found];
  });

  /** Does nothing while another modal dialog is up. */
  show() {
    if (document.querySelector('dialog[open]')) return;
    this.query.set('');
    this.input().nativeElement.value = '';
    this.open.set(true);
    this.dialog().nativeElement.showModal();
    this.input().nativeElement.focus();
    this.select(0);
  }

  private close() {
    this.dialog().nativeElement.close();
    this.open.set(false);
  }

  @HostListener('window:keydown', ['$event'])
  onShortcut(e: KeyboardEvent) {
    if (e.code !== 'KeyK' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (this.open()) this.close();
    else this.show();
  }

  protected select(i: number) {
    this.active.set(i);
    // after render, so the row exists
    setTimeout(() => document.getElementById(`palette-${i}`)?.scrollIntoView?.({ block: 'nearest' }));
  }

  protected onKey(e: KeyboardEvent) {
    const n = this.results().length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) this.select((this.active() + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const entry = this.results()[this.active()];
      if (entry) this.run(entry);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
    }
  }

  protected run(entry: Entry) {
    this.close();
    entry.run();
  }
}
