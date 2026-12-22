import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Api } from './api';

// Fake matchMedia installed before viewport.ts is first imported (via ./app below).
const listeners: ((e: { matches: boolean }) => void)[] = [];
window.matchMedia = ((q: string) => ({
  matches: false, media: q,
  addEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.push(l),
})) as unknown as typeof window.matchMedia;
const isNarrow = { set: (v: boolean) => listeners.forEach((l) => l({ matches: v })) };

async function setup(narrow: boolean, inbox = 0) {
  const { App } = await import('./app');
  isNarrow.set(narrow);
  TestBed.configureTestingModule({
    imports: [App],
    providers: [
      provideRouter(['month', 'records', 'history', 'forecast', 'goals', 'meals', 'year'].map((path) => ({ path, children: [] }))),
      provideHttpClient(), provideHttpClientTesting(),
      { provide: Api, useValue: { accounts: async () => [], meta: async () => ({ groups: [], excludedGroups: [], accounts: [], months: [], demo: false }) } },
    ],
  });
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  const http = TestBed.inject(HttpTestingController);
  http.match('/api/possible-duplicates').forEach((r) => r.flush(Array(inbox).fill({})));
  http.match('/api/unclassified').forEach((r) => r.flush([]));
  http.match('/api/cash-topups').forEach((r) => r.flush({ cashAccountId: null, items: [] }));
  http.match('/api/cash-splits').forEach((r) => r.flush({ cashAccountId: null, emergency: null, items: [] }));
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture;
}

describe('narrow navigation', () => {
  beforeEach(() => {
    localStorage.removeItem('nav-counts');
    const p = HTMLDialogElement.prototype;
    p.showModal = function () { this.setAttribute('open', ''); };
    p.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
  });

  it('renders the tab bar only when narrow', async () => {
    const f = await setup(true);
    const tabs = f.nativeElement.querySelectorAll('nav.tabbar > *');
    expect([...tabs].map((t: HTMLElement) => t.textContent!.trim())).toEqual(['Month', 'Records', '', 'Inbox', 'More']);
    expect(f.nativeElement.querySelector('aside.side')).toBeNull();
  });

  it('shows the page title in the top bar', async () => {
    const f = await setup(true);
    await TestBed.inject(Router).navigateByUrl('/records');
    f.detectChanges();
    expect(f.nativeElement.querySelector('.topbar h1')?.textContent).toBe('Records');
  });

  it('has no tab bar on desktop', async () => {
    const f = await setup(false);
    expect(f.nativeElement.querySelector('.tabbar')).toBeNull();
    expect(f.nativeElement.querySelector('aside.side nav')).toBeTruthy();
  });

  it('shows the inbox badge when count > 0', async () => {
    const f = await setup(true, 3);
    expect(f.nativeElement.querySelector('.tabbar .badge')?.textContent).toBe('3');
  });

  it('opens and closes the menu, closes on route change, returns focus', async () => {
    const f = await setup(true);
    const el: HTMLElement = f.nativeElement;
    const dialog = el.querySelector('dialog')!;
    const more = el.querySelector('.tabbar button') as HTMLButtonElement;
    more.click();
    f.detectChanges();
    expect(dialog.open).toBe(true);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    (el.querySelector('[aria-label="Close menu"]') as HTMLButtonElement).click();
    f.detectChanges();
    expect(dialog.open).toBe(false);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);

    more.click();
    await TestBed.inject(Router).navigateByUrl('/records');
    f.detectChanges();
    expect(dialog.open).toBe(false);
  });

  const used = (el: HTMLElement) => [...el.querySelectorAll('.sheet .most a')].map((a) => a.textContent!.trim());

  it('puts the four most opened screens first, without the tab bar ones', async () => {
    const f = await setup(true);
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.sheet .most')).toBeNull();
    const router = TestBed.inject(Router);
    for (const url of ['/month', '/records', '/goals', '/history', '/forecast', '/history', '/meals', '/forecast', '/history', '/year', '/month']) await router.navigateByUrl(url);
    f.detectChanges();
    expect(used(el)).toEqual(['History', 'Forecast', 'Goals', 'Year']);
    expect(el.querySelector('.sheet nav .sect')!.textContent).toBe('Most used');
    expect(JSON.parse(localStorage.getItem('nav-counts')!).history).toBe(3);
  });

  it('survives corrupt visit counts', async () => {
    localStorage.setItem('nav-counts', '{nope');
    const f = await setup(true);
    await TestBed.inject(Router).navigateByUrl('/goals');
    f.detectChanges();
    expect(used(f.nativeElement)).toEqual(['Goals']);
  });

  it('keeps the theme button in the menu, not in the top bar, and no Most used on desktop', async () => {
    const f = await setup(true);
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.topbar [aria-label^="Switch to"]')).toBeNull();
    expect(el.querySelector('.sheet [aria-label^="Switch to"]')).toBeTruthy();
    TestBed.resetTestingModule();
    localStorage.setItem('nav-counts', '{"goals":2}');
    const wide = await setup(false);
    expect(wide.nativeElement.querySelector('.most')).toBeNull();
  });
});
