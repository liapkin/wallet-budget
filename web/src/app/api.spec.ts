import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Api } from './api';
import { config } from './testing/fixtures';

describe('Api cache', () => {
  let api: Api;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(Api);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('shares concurrent calls and reuses the value', async () => {
    const [a, b] = [api.config(), api.config()];
    http.expectOne('/api/config').flush(config());
    await Promise.all([a, b]);
    await api.config();
    http.expectNone('/api/config');
  });

  it('returns clones', async () => {
    const a = api.config();
    http.expectOne('/api/config').flush(config());
    (await a).wallet.groups.length = 0;
    expect((await api.config()).wallet.groups.length).toBeGreaterThan(0);
  });

  it('a mutation invalidates', async () => {
    const a = api.meta();
    http.expectOne('/api/meta').flush({});
    await a;
    const w = api.sync();
    http.expectOne('/api/sync').flush({});
    await w;
    const b = api.meta();
    http.expectOne('/api/meta').flush({});
    await b;
  });
});

describe('Api kept answers', () => {
  let api: Api;
  let http: HttpTestingController;
  let newer: number;
  const settle = () => new Promise((r) => setTimeout(r, 0));
  /** `api.owed()` answered with `value`, then left to grow old. */
  const seen = async (value: unknown[]) => {
    const p = api.owed();
    http.expectOne('/api/owed').flush(value);
    await p;
    vi.setSystemTime(Date.now() + 10_000);
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(Api);
    http = TestBed.inject(HttpTestingController);
    newer = 0;
    api.onNewer = () => newer++;
  });
  afterEach(() => {
    vi.useRealTimers();
    http.verify();
  });

  it('shows the last answer at once and tells only when the new one differs', async () => {
    await seen([1]);
    expect(await api.owed()).toEqual([1]);
    http.expectOne('/api/owed').flush([1]);
    await settle();
    expect(newer).toBe(0);
    vi.setSystemTime(Date.now() + 10_000);
    expect(await api.owed()).toEqual([1]);
    http.expectOne('/api/owed').flush([2]);
    await settle();
    expect(newer).toBe(1);
    // the reload this causes does not ask again
    expect(await api.owed()).toEqual([2]);
  });

  it('never shows an answer from before a write again', async () => {
    await seen([1]);
    const w = api.sync();
    http.expectOne('/api/sync').flush({});
    await w;
    let got: unknown;
    const p = api.owed().then((v) => (got = v));
    await settle();
    expect(got).toBeUndefined();
    http.expectOne('/api/owed').flush([2]);
    await p;
    expect(got).toEqual([2]);
  });

  it('asks again when a write came between the question and the answer', async () => {
    const p = api.owed();
    const old = http.expectOne('/api/owed');
    const w = api.sync();
    http.expectOne('/api/sync').flush({});
    await w;
    old.flush([1]);
    await settle();
    http.expectOne('/api/owed').flush([2]);
    expect(await p).toEqual([2]);
  });

  it('a screen that loaded during a write is told to load again after it', async () => {
    const w = api.sync();
    const p = api.owed();
    http.expectOne('/api/owed').flush([1]);
    await p;
    expect(newer).toBe(0);
    http.expectOne('/api/sync').flush({});
    await w;
    expect(newer).toBe(1);
  });

  it('a refused refresh is not hidden behind old figures', async () => {
    await seen([1]);
    expect(await api.owed()).toEqual([1]);
    http.expectOne('/api/owed').flush({}, { status: 500, statusText: 'x' });
    await settle();
    expect(newer).toBe(1);
    const p = api.owed().catch((e) => e.status);
    http.expectOne('/api/owed').flush({}, { status: 500, statusText: 'x' });
    expect(await p).toBe(500);
    expect(newer).toBe(1);
  });

  it('month-close ticks are always asked for, as they are saved back whole', async () => {
    for (const done of [['a'], ['a', 'b']]) {
      const p = api.monthClose('2026-01');
      http.expectOne('/api/month-close/2026-01').flush({ done });
      expect((await p).done).toEqual(done);
    }
  });

  it('keeps the last answer without a connection, but passes other errors on', async () => {
    await seen([1]);
    api.clearCache();
    const p = api.owed();
    http.expectOne('/api/owed').error(new ProgressEvent('error'));
    expect(await p).toEqual([1]);
    const q = api.owed().catch((e) => e.status);
    http.expectOne('/api/owed').flush({}, { status: 500, statusText: 'x' });
    expect(await q).toBe(500);
  });

  it('the config to edit is never an old one', async () => {
    const a = api.config();
    http.expectOne('/api/config').flush(config());
    await a;
    vi.setSystemTime(Date.now() + 61_000);
    let got = false;
    const p = api.config().then(() => (got = true));
    await settle();
    expect(got).toBe(false);
    http.expectOne('/api/config').flush(config());
    await p;
  });

  it('counts what is under way', async () => {
    const p = api.owed();
    expect(api.loading()).toBe(1);
    http.expectOne('/api/owed').flush([]);
    await p;
    expect(api.loading()).toBe(0);
  });
});
