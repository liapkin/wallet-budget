import { Component, computed, DestroyRef, effect, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { NavigationEnd, NavigationStart, Router, Scroll, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { currency, dayLabel, fmt } from './format';
import { Api } from './api';
import { Brand } from './ui/brand';
import { demoMode, exitDemo, reloadIfSwitched, storageKey } from './ui/demo';
import { Icon } from './ui/icons';
import { Palette } from './ui/palette';
import { Pip } from './ui/pip';
import { hidden, togglePrivacy } from './ui/privacy';
import { cycleTheme, theme, themeLabel } from './ui/theme';
import { live, Refresh } from './ui/refresh';
import { scrollBackTo } from './ui/scroll-back';
import { sheetSwipe } from './ui/sheet';
import { Toasts } from './ui/toast';
import { Access } from './access';
import { NAV } from './nav';
import { narrow } from './ui/viewport';

const TAB_BAR = new Set(['month', 'records', 'inbox']);
/** How often each menu screen was opened on this device. */
const readVisits = (): Record<string, number> => {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey('nav-counts')) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

@Component({
  imports: [RouterOutlet, RouterLink, RouterLinkActive, NgTemplateOutlet, Brand, Icon, Palette, Pip, Toasts],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected nav = NAV;
  protected demoMode = demoMode;
  protected exitDemo = () => exitDemo();
  protected refresh = inject(Refresh);
  protected access = inject(Access);
  private api = inject(Api);
  private http = inject(HttpClient);
  /** Badge is decorative: a failed count shows nothing rather than an error. */
  private count = (url: string) => firstValueFrom(this.http.get<unknown[] | { items: unknown[] }>(url)).then((l) => (Array.isArray(l) ? l : l.items).length, () => 0);
  protected inbox = live({
    loader: async () => (await Promise.all([this.count('/api/possible-duplicates'), this.count('/api/unclassified'), this.count('/api/cash-topups'), this.count('/api/cash-splits')])).reduce((n, c) => n + c, 0),
  });
  protected narrow = narrow;
  private visits = signal(readVisits());
  private lastPath = '';
  protected mostUsed = computed(() => {
    const visits = this.visits();
    const count = (path: string) => Number(visits[path]) || 0;
    return NAV.flatMap((g) => g.items)
      .filter((i) => !TAB_BAR.has(i.path) && count(i.path) > 0)
      .sort((a, b) => count(b.path) - count(a.path))
      .slice(0, 4);
  });
  protected menuOpen = signal(false);
  /** Top bar title on the narrow shell; empty (brand shown) for pages outside the menu. */
  protected title = signal('');
  /** Pull-to-refresh distance in px, 0 when idle. */
  protected pull = signal(0);
  /** "+" on Records itself opens the form without another step in the history. */
  protected onRecords = computed(() => this.title() === 'Records');
  protected refreshing = signal(false);
  private pullY: number | null = null;
  private dialog = viewChild<ElementRef<HTMLDialogElement>>('navDialog');
  private moreBtn = viewChild<ElementRef<HTMLButtonElement>>('moreBtn');
  protected ready = signal(false);
  protected hidden = hidden;
  protected backgrounded = signal(document.visibilityState === 'hidden');
  private hiddenAt = 0;
  protected togglePrivacy = togglePrivacy;
  protected theme = theme;
  protected cycleTheme = cycleTheme;
  protected themeIcon = { light: 'sun', dark: 'moon' } as const;
  protected themeLabel = themeLabel;
  protected dayLabel = dayLabel;
  protected accounts = live({ loader: () => this.api.accounts() });
  protected shown = computed(() => (this.accounts.value() ?? []).filter((a) => !a.id.startsWith('local:') && a.balanceCents !== null));
  protected total = computed(() => this.shown().filter((a) => a.currency === currency()).reduce((s, a) => s + a.balanceCents!, 0));
  protected fmt = fmt;
  protected currency = currency;
  protected foreign = (cents: number, cur: string) => (hidden() ? '••••' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur }).format(cents / 100));
  protected meta = live({ loader: () => this.api.meta() });

  constructor() {
    const destroyed = inject(DestroyRef);
    destroyed.onDestroy(sheetSwipe());
    // the balances hang from the top bar, so they go when the page moves; not a HostListener, as each one runs change detection
    const hideBalances = () => document.querySelector<HTMLElement>('#balances:popover-open')?.hidePopover();
    if ('popover' in HTMLElement.prototype) {
      window.addEventListener('scroll', hideBalances, { passive: true });
      destroyed.onDestroy(() => window.removeEventListener('scroll', hideBalances));
    }
    const router = inject(Router);
    const labels = new Map(NAV.flatMap((g) => g.items.map((i) => [i.path, i.label] as const)));
    let stopScroll: (() => void) | undefined;
    router.events.subscribe((e) => {
      if (e instanceof NavigationStart) stopScroll?.();
      // the router scrolls once, often before the screen has its height back; this comes after it
      if (e instanceof Scroll && e.position) requestAnimationFrame(() => (stopScroll = scrollBackTo(e.position![1])));
      this.closeMenu();
      if (!(e instanceof NavigationEnd)) return;
      const path = e.urlAfterRedirects.split(/[/?#]/)[1];
      this.title.set(labels.get(path) ?? '');
      // a query change on the same screen is not another visit
      if (labels.has(path) && path !== this.lastPath) this.countVisit(path);
      this.lastPath = path;
    });
    effect(() => {
      document.documentElement.classList.toggle('has-tabbar', this.narrow());
    });
    effect(() => {
      document.body.classList.toggle('privacy', this.hidden() || this.backgrounded());
    });
    effect(() => {
      if (!('setAppBadge' in navigator)) return;
      const n = this.inbox.value() ?? 0;
      const badge = n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge();
      // iOS rejects without notification permission; nothing to recover.
      badge.catch(() => {});
    });
    effect(() => {
      if (this.meta.isLoading() || this.meta.error()) {
        this.refresh.demo.set(null);
        this.refresh.currencyLocked.set(true);
      } else if (this.meta.hasValue()) {
        this.refresh.applyMeta(this.meta.value()!);
        void this.refresh.resumeWalletSync();
        this.ready.set(true);
      }
    });
  }

  private countVisit(path: string) {
    this.visits.update((v) => ({ ...v, [path]: (Number(v[path]) || 0) + 1 }));
    try { localStorage.setItem(storageKey('nav-counts'), JSON.stringify(this.visits())); } catch { /* storage unavailable: counts last for this session */ }
  }

  protected openMenu() {
    this.dialog()?.nativeElement.showModal();
    this.menuOpen.set(true);
  }

  protected closeMenu() {
    const d = this.dialog()?.nativeElement;
    if (d?.open) d.close();
    this.onMenuClosed();
  }

  /** Native Escape/close also lands here, keeping the signal in sync. */
  protected onMenuClosed() {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    this.moreBtn()?.nativeElement.focus();
  }

  @HostListener('window:pageshow')
  @HostListener('window:focus')
  onShown() {
    reloadIfSwitched();
  }

  @HostListener('document:visibilitychange')
  onVisibilityChange() {
    const away = document.visibilityState === 'hidden';
    // returning early keeps the old page blurred while the other mode loads
    if (!away && reloadIfSwitched()) return;
    this.backgrounded.set(away);
    if (away) return void (this.hiddenAt = Date.now());
    // the server syncs hourly on its own; an installed app resumed later would keep showing what it loaded before
    if (this.hiddenAt && Date.now() - this.hiddenAt > 5 * 60_000) {
      this.api.clearCache();
      this.refresh.tick.update((n) => n + 1);
    }
  }

  // Pull to refresh: the browser's own gesture is off (overscroll-behavior) and would reload the whole app.
  @HostListener('document:touchstart', ['$event'])
  onTouchStart(e: TouchEvent) {
    let el = e.target as HTMLElement | null;
    let free = this.narrow() && window.scrollY <= 0 && !document.querySelector('dialog[open]');
    for (; free && el; el = el.parentElement) free = el.scrollTop <= 0 && !el.hasAttribute('popover') && !el.classList.contains('pop');
    this.pullY = free ? e.touches[0].clientY : null;
  }

  @HostListener('document:touchmove', ['$event'])
  onTouchMove(e: TouchEvent) {
    if (this.pullY === null) return;
    if (window.scrollY > 0) return this.endPull(false);
    this.pull.set(Math.max(0, Math.min((e.touches[0].clientY - this.pullY) / 2, 80)));
  }

  @HostListener('document:touchend')
  @HostListener('document:touchcancel')
  onTouchEnd() {
    this.endPull(this.pull() >= 60);
  }

  private endPull(go: boolean) {
    this.pullY = null;
    this.pull.set(0);
    if (!go) return;
    navigator.vibrate?.(10);
    if (this.refresh.walletAvailable()) return void this.refresh.fetchWallet();
    this.api.clearCache();
    this.refresh.tick.update((n) => n + 1);
    void this.showRefreshing();
  }

  /** Turns until everything asked for has come, and at least long enough to be seen. */
  private async showRefreshing() {
    this.refreshing.set(true);
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await wait(500);
    while (this.api.loading() > 0) await wait(100);
    this.refreshing.set(false);
  }

  @HostListener('window:online')
  onOnline() {
    this.api.clearCache();
    this.refresh.tick.update((n) => n + 1);
  }

  @HostListener('window:keydown', ['$event'])
  handleKeydown(event: KeyboardEvent) {
    if (event.shiftKey && (event.code === 'KeyH' || event.code === 'KeyT')) {
      const target = event.target as any;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target?.contentEditable === 'true') {
        return;
      }
      event.preventDefault();
      if (event.code === 'KeyH') this.togglePrivacy();
      else cycleTheme();
    }
  }
}
