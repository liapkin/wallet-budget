import { HttpClient, HttpHeaders, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { loadChecks, saveChecks } from './checklist';
import { demoInterceptor, demoMode, enterDemo, exitDemo, readDemo, reloadIfSwitched, storageKey } from './demo';

describe('demo mode', () => {
  afterEach(() => {
    exitDemo(() => {});
    demoMode.set(false);
    localStorage.clear();
  });

  function call(url: string, mark: string | null) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([demoInterceptor])), provideHttpClientTesting()] });
    const result: { body?: unknown; error?: { status: number } } = {};
    TestBed.inject(HttpClient).get(url).subscribe({ next: (body) => (result.body = body), error: (error) => (result.error = error) });
    const sent = TestBed.inject(HttpTestingController).expectOne(url);
    sent.flush({ n: 1 }, mark === null ? {} : { headers: new HttpHeaders({ 'x-demo': mark }) });
    return { ...result, header: sent.request.headers.get('X-Demo') };
  }

  it.each([
    [false, null, true],
    [false, '0', true],
    [false, '1', false],
    [true, '1', true],
    [true, '0', false],
    [true, null, false],
  ])('page demo %s, answer marked %s: accepted %s', (demo, mark, accepted) => {
    demoMode.set(demo);
    const r = call('/api/meta', mark);
    expect(r.header).toBe(demo ? '1' : '0');
    expect(r.body).toEqual(accepted ? { n: 1 } : undefined);
    expect(r.error?.status).toBe(accepted ? undefined : 409);
  });

  it('leaves other requests alone', () => {
    demoMode.set(true);
    const r = call('/icons/x.json', null);
    expect(r.header).toBeNull();
    expect(r.body).toEqual({ n: 1 });
  });

  it('enter sets the cookie, exit clears it, both load a new page', () => {
    const go = vi.fn();
    enterDemo(go);
    expect(readDemo()).toBe(true);
    exitDemo(go);
    expect(readDemo()).toBe(false);
    expect(go).toHaveBeenCalledTimes(2);
    expect(readDemo('a=1; demo=10')).toBe(false);
    expect(readDemo('a=1; demo=1')).toBe(true);
  });

  it('reloads a page whose mode no longer matches the cookie', () => {
    const reload = vi.fn();
    expect(reloadIfSwitched(reload)).toBe(false);
    enterDemo(() => {});
    expect(reloadIfSwitched(reload)).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('keeps device storage apart', () => {
    expect(storageKey('nav-counts')).toBe('nav-counts');
    saveChecks({ mine: 1 });
    demoMode.set(true);
    expect(storageKey('nav-counts')).toBe('demo:nav-counts');
    expect(loadChecks(2)).toEqual({});
    saveChecks({ guest: 1 });
    demoMode.set(false);
    expect(loadChecks(2)).toEqual({ mine: 1 });
  });
});
