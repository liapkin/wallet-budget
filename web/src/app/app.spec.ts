import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { App } from './app';
import { Api } from './api';
import { routes } from './app.routes';
import { setTheme, theme } from './ui/theme';
import { currency } from './format';
import { Access } from './access';
import { vi } from 'vitest';

describe('App', () => {
  it('should create the app', () => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    expect(TestBed.createComponent(App).componentInstance).toBeTruthy();
  });

  it('balance chip sums accounts in the selected currency', async () => {
    currency.set('USD');
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: Api, useValue: { accounts: async () => [{ id: 'u1', name: 'US', balanceCents: 2000, currency: 'USD', updatedAt: null }, { id: 'e1', name: 'Home', balanceCents: 1000, currency: 'EUR', updatedAt: null }], meta: () => new Promise(() => {}) } }],
    });
    const f = TestBed.createComponent(App);
    f.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    f.detectChanges();
    currency.set('EUR');
    expect(f.nativeElement.querySelector('.bal')?.textContent).toContain('20');
    expect(f.nativeElement.querySelector('#balances')?.textContent).toContain('Home');
  });

  it('toggles theme with Shift+T and shows demo mode in both shells', async () => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: Api, useValue: { accounts: async () => [], meta: async () => ({ groups: [], excludedGroups: [], accounts: [], months: [], demo: true }) } },
      ],
    });
    setTheme('light');
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.match('/api/possible-duplicates').forEach((r) => r.flush([]));
    http.match('/api/unclassified').forEach((r) => r.flush([]));
    http.match('/api/cash-topups').forEach((r) => r.flush({ cashAccountId: null, items: [] }));
    http.match('/api/cash-splits').forEach((r) => r.flush({ cashAccountId: null, emergency: null, items: [] }));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.accent-soft').length).toBe(2);
    expect(fixture.nativeElement.textContent).not.toContain('Fetch from Wallet');

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT', shiftKey: true }));
    expect(theme()).toBe('dark');
  });

  it('shows a top-level sign-in action for expired sessions', () => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const access = TestBed.inject(Access);
    vi.spyOn(access, 'reload').mockImplementation(() => undefined);
    access.problem.set('session');
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const alert = fixture.nativeElement.querySelector('[role="alert"]');
    expect(alert.textContent).toContain('Session expired');
    const button = alert.querySelector('button') as HTMLButtonElement;
    expect(button.textContent).toContain('Reload and sign in');
    button.click();
    expect(access.reload).toHaveBeenCalledOnce();
  });
});
