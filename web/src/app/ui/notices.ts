import { Component, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink, type Params } from '@angular/router';
import type { Notice } from '../../../../shared/src/notices.ts';
import { Api } from '../api';
import { fmt } from '../format';
import { Icon } from './icons';
import { PipLive } from './pip';
import { live } from './refresh';
import { Toast } from './toast';

const dayParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
/** '2026-12-12' as 'Sat 12 Dec'. */
const day = (d: string | null) => {
  if (!d) return '';
  const p = Object.fromEntries(dayParts.formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p['weekday']} ${p['day']} ${p['month']}`;
};
const monthName = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long' });

export function sentence(n: Notice): string {
  const amount = fmt(n.cents ?? 0);
  const ref = fmt(n.refCents ?? 0);
  switch (n.kind) {
    case 'short': return `Money may run out on ${day(n.day)}, before payday.`;
    case 'twice': return `Charged twice? ${n.label}, ${amount}, ${day(n.day)}.`;
    case 'limit': return `${n.label} is at ${amount} of its ${ref} limit.`;
    case 'missing': return `${n.label} has not been paid yet. It was due ${day(n.day)}.`;
    case 'rise': return `${n.label} went up from ${ref} to ${amount}.`;
    case 'large': return `${n.label} was ${amount}. ${n.group} payments are usually about ${ref}.`;
    case 'new': return `New monthly charge: ${n.label}, ${amount}.`;
    case 'hot': return `${n.group} is at ${amount}. By this day it is usually about ${ref}.`;
    case 'yearly': return `${n.label}, ${amount}, is due ${day(n.day)}.`;
    case 'recap': return `Your ${monthName.format(new Date(`${n.month}-01`))} recap is ready.`;
    case 'count': return `You last counted your cash on ${day(n.day)}.`;
  }
}

type Link = { text: string; path: string[]; query?: Params };
const recurring: Link = { text: 'See recurring', path: ['/recurring'] };

function linkOf(n: Notice): Link {
  switch (n.kind) {
    case 'short': return { text: 'See forecast', path: ['/forecast'] };
    case 'twice': return { text: 'Check records', path: ['/records'], query: { month: n.month } };
    case 'large': return { text: 'Check records', path: ['/records'], query: { month: n.month, group: n.group } };
    case 'limit':
    case 'hot': return { text: `See ${n.group}`, path: ['/analysis', n.group!], query: { month: n.month } };
    case 'recap': return { text: 'Play recap', path: ['/month'], query: { recap: 1, month: n.month } };
    case 'count': return { text: 'Count cash', path: ['/cash'] };
    default: return recurring;
  }
}

const TONE: Record<Notice['kind'], string> = {
  short: 'bad', twice: 'bad', limit: 'warn', missing: 'warn', rise: 'warn', large: 'warn', hot: 'warn', new: 'accent', yearly: 'accent', recap: 'accent', count: 'accent',
};

/** `<app-notices />`: what Pip noticed. Secondary info, so loading, empty and failure all show nothing. */
@Component({
  selector: 'app-notices',
  imports: [Icon, PipLive, RouterLink],
  template: `
    @if (items.hasValue() && items.value().length) {
      <section class="card" aria-label="Pip noticed">
        <div class="card-head" [class.quiet]="brief() && !all()">
          <app-pip-live [scale]="2" />
          <h2 #head tabindex="-1">Pip noticed</h2>
        </div>
        <ul>
          @for (n of rows(); track n.key) {
            <li [class]="tone[n.kind]" animate.leave="notice-leave">
              <div class="text">
                <span>{{ sentence(n) }}</span>
                @let l = link(n);
                <a class="link" [routerLink]="l.path" [queryParams]="l.query" (click)="n.kind === 'recap' && dismiss(n)">{{ l.text }}</a>
              </div>
              <button type="button" class="icon" [attr.aria-label]="'Dismiss: ' + sentence(n)" (click)="dismiss(n, $event)"><app-icon name="x" /></button>
            </li>
          }
        </ul>
        @if (!shown().length) { <p class="muted">Nothing else for now.</p> }
        @if (brief() && shown().length > 1) {
          <button type="button" class="more" [class.corner]="!all()" [attr.aria-expanded]="all()" (click)="all.set(!all())">{{ all() ? 'Show fewer' : 'Show all' }}</button>
        }
      </section>
    }`,
  styles: `
    :host { display: block; }
    .card-head { justify-content: flex-start; }
    .card-head h2 { flex: 0 1 auto; }
    /* one notice on a phone needs no heading; it stays for screen readers and focus */
    section:has(> .quiet) { position: relative; }
    .more.corner { position: absolute; right: var(--sp-3); bottom: var(--sp-2); width: auto; margin: 0; }
    .card-head.quiet { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-3); }
    li { display: flex; align-items: center; gap: var(--sp-3); border-left: 4px solid var(--accent); padding-left: var(--sp-3); }
    li.bad { border-left-color: var(--bad); }
    li.warn { border-left-color: var(--warn); }
    .text { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--sp-3); overflow-wrap: anywhere; }
    button { flex: none; }
    .more { width: 100%; min-height: 44px; margin-top: var(--sp-3); }
    p { margin: 0; }
    .notice-leave { animation: notice-out 0.2s ease-in forwards; }
    @keyframes notice-out { to { opacity: 0; transform: translateX(16px); } }
  `,
})
export class Notices {
  /** Only the most urgent notice until asked for the rest; the list arrives most urgent first. */
  brief = input(false);
  protected all = signal(false);
  private api = inject(Api);
  private toast = inject(Toast);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private head = viewChild<ElementRef<HTMLElement>>('head');
  protected sentence = sentence;
  protected link = linkOf;
  protected tone = TONE;
  protected items = live({ loader: () => this.api.notices() });
  private gone = signal<ReadonlySet<string>>(new Set());
  protected shown = () => this.items.value()!.filter((n) => !this.gone().has(n.key));
  protected rows = () => (this.brief() && !this.all() ? this.shown().slice(0, 1) : this.shown());

  /** `click` is the dismiss button's; without it (following the recap link) focus stays where it goes. */
  protected async dismiss(n: Notice, click?: Event) {
    if (click) {
      const buttons = [...this.host.nativeElement.querySelectorAll<HTMLElement>('li:not(.notice-leave) button')];
      const i = buttons.indexOf(click.currentTarget as HTMLElement);
      (buttons[i + 1] ?? buttons[i - 1] ?? this.head()?.nativeElement)?.focus();
    }
    this.gone.update((s) => new Set(s).add(n.key));
    try {
      await this.api.dismissNotice(n.key);
    } catch (e: any) {
      this.gone.update((s) => new Set([...s].filter((k) => k !== n.key)));
      this.toast.show(e?.error?.error ?? 'Could not dismiss', 'err');
    }
  }
}
