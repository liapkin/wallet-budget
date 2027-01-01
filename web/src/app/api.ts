import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { finalize, firstValueFrom, type Observable } from 'rxjs';
import type { Linked } from '../../../shared/src/budget.ts';
import type { Config, Currency, YearlyBill } from '../../../shared/src/types.ts';
import type { CryptoSummary } from '../../../shared/src/crypto.ts';
import type { YearHighlights } from '../../../shared/src/highlights.ts';
import type { ChallengeStatus } from '../../../shared/src/challenge.ts';
import type { OwedStatus } from '../../../shared/src/owed.ts';
import type { RecurringItem } from '../../../shared/src/recurring.ts';
import type { Forecast } from '../../../shared/src/forecast.ts';
import type { CashCount } from '../../../shared/src/cash.ts';
import type { PaydayPlan } from '../../../shared/src/payday.ts';
import type { Notice } from '../../../shared/src/notices.ts';
import type { Summary } from '../../../shared/src/summary.ts';
import type { SyncJob } from '../../../shared/src/sync-job.ts';

export type Row = {
  id: number;
  source: 'import' | 'api' | 'manual';
  account: string;
  category: string;
  amountCents: number;
  type: 'Expenses' | 'Income';
  paymentType: string;
  note: string;
  dateUtc: string;
  groupOverride: string | null;
  isDup: boolean;
  dupOf: number | null;
  grp: string;
  month: string;
  createdInApp?: boolean;
  /** The core line this record is linked to; it then counts there and nowhere else. */
  coreKey?: string | null;
};
/** What could make up one core line in one month; `fed` only for lines fed by groups. */
export type CoreCandidates = { linked: Row[]; suggested: Row[]; others: Row[]; fed?: Row[] };
export type Meta = {
  groups: string[]; excludedGroups: string[]; accounts: string[]; months: string[]; demo?: boolean; lastSync?: string | null; completeFrom?: string | null;
  /** Hosted only: the server has a separate demo database to switch to. */
  demoSwitch?: boolean;
  /** Hosted only: speech can be turned into text. */
  voice?: boolean;
  currency?: Currency; currencyLocked?: boolean;
};
export type CashSplit = Row & { paired: boolean; parts: { key: string; label: string; cents: number }[] };
export type Cash = { hasAccount: boolean; walletCents: number | null; count: CashCount | null; pocketCents: number | null; records: Row[] };
export type CashSplits = { cashAccountId: string | null; emergency: string | null; items: CashSplit[] };
export type MonthClose = { transfers: { key: string; label: string; from: string; to: string; cents: number; gap?: number; optional?: boolean }[]; done: string[] };
export type Unclassified = Row & { suggestion: { group: string; confidence: number } | null };
export type Account = { id: string; name: string; balanceCents: number | null; currency: string; updatedAt: string };
export type Actuals = Record<string, Record<string, number>>;
export type WalletCategory = { id: string; name: string; parent: string };
export type NewRecord = {
  date: string; amount: string; note: string; type: string; account: string;
  toWallet?: boolean; accountId?: string; categoryId?: string;
};

export type RecurringData = {
  items: RecurringItem[];
  totalCents: number;
  yearly: { bills: (YearlyBill & { nextDay: string })[]; suggestions: YearlyBill[]; yearCents: number; monthCents: number };
};

export type CryptoData = { summary: CryptoSummary; updatedAt: string | null };

export type YearData = {
  year: number; totalCents: number; prevTotalCents: number;
  groups: { group: string; cents: number; prevCents: number; deltaCents: number }[];
  best: { month: string; cents: number } | null; worst: { month: string; cents: number } | null;
};
export type BalanceSnap = { day: string; account: string; balanceCents: number };

@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  private cache = new Map<string, { at: number; p: Promise<unknown> }>();

  /** Shares in-flight/recent (60s) GETs of the config, which is edited and saved whole: never an old one. Any write drops it. */
  private cached<T>(url: string): Promise<T> {
    const hit = this.cache.get(url);
    if (hit && Date.now() - hit.at < 60_000) return hit.p.then((v) => structuredClone(v) as T);
    const p = this.fetch<T>(url);
    const entry = { at: Date.now(), p };
    this.cache.set(url, entry);
    p.catch(() => this.cache.get(url) === entry && this.cache.delete(url));
    return p.then((v) => structuredClone(v));
  }

  /** What each GET last answered, for this page's life only. `outdated`: something was saved since, so it is not shown again. */
  private last = new Map<string, { at: number; value: unknown; outdated?: true }>();
  private inFlight = new Map<string, Promise<unknown>>();
  /** Goes up with every save, so an answer asked for before one is known to be old. */
  private saves = 0;
  private writing = 0;
  /** A screen asked for data while something was being saved, so what it got may be from before. */
  private askedWhileWriting = false;
  /** Called when a screen was shown the last known data and newer has come in. */
  onNewer: (() => void) | null = null;
  /** GETs under way. */
  readonly loading = signal(0);

  private async fetch<T>(url: string, params: Record<string, string> = {}): Promise<T> {
    this.loading.update((n) => n + 1);
    try {
      return await firstValueFrom(this.http.get<T>(url, { params }));
    } finally {
      this.loading.update((n) => n - 1);
    }
  }

  /**
   * A GET for showing: the last known answer at once, with a new one fetched behind it, so going back to a screen
   * never starts empty. After a save the screen waits for the new answer. Without a connection the last known
   * answer stays. Not for anything that is saved back.
   */
  private view<T>(url: string, options: { params?: Record<string, string>; maxAge?: number } = {}): Promise<T> {
    const { params = {}, maxAge = 3000 } = options;
    const key = `${url}?${new URLSearchParams(params)}`;
    const old = this.last.get(key) as { at: number; value: T; outdated?: true } | undefined;
    const known = async () => structuredClone(old!.value);
    const show = !!old && !old.outdated;
    if (this.writing) this.askedWhileWriting = true;
    if (show && Date.now() - old.at < maxAge) return known();

    const saves = this.saves;
    let load = this.inFlight.get(key) as Promise<T> | undefined;
    if (!load) {
      load = this.fetch<T>(url, params);
      this.inFlight.set(key, load);
      load.then((value) => {
        if (saves === this.saves) {
          this.inFlight.delete(key);
          this.last.set(key, { at: Date.now(), value });
          if (!show || JSON.stringify(value) === JSON.stringify(old.value)) return;
        }
        if (show) this.onNewer?.();
      }, (e) => {
        if (saves === this.saves) this.inFlight.delete(key);
        // the server refused: let the screen ask again and say so, rather than keep old figures as if they were current
        if (!show || !(e?.status >= 400) || e.status === 401) return;
        old.outdated = true;
        this.onNewer?.();
      });
    }
    if (show) return known();
    return load.then((v) => (saves === this.saves ? structuredClone(v) : this.view<T>(url, options)), (e) => {
      if (old && e?.status === 0) return known();
      throw e;
    });
  }

  clearCache = () => {
    this.saves++;
    this.cache.clear();
    this.inFlight.clear();
    for (const entry of this.last.values()) entry.outdated = true;
  };

  private write<T>(req: Observable<T>): Promise<T> {
    this.clearCache();
    this.writing++;
    return firstValueFrom(req.pipe(finalize(() => {
      this.clearCache();
      if (--this.writing || !this.askedWhileWriting) return;
      this.askedWhileWriting = false;
      this.onNewer?.();
    })));
  }

  transcribe = (sound: Blob) => firstValueFrom(this.http.post<{ text: string; other?: string }>('/api/transcribe', sound, { headers: { 'content-type': 'audio/wav' } }));
  summary = () => this.view<{ spend: Summary; income: Record<string, number>; big?: Record<string, Record<string, number>>; linked?: Record<string, Linked> }>('/api/summary');
  recurring = () => this.view<RecurringData>('/api/recurring');
  highlights = (year: number) => this.view<YearHighlights>(`/api/year/${year}/highlights`, { maxAge: 60_000 });
  challenge = () => this.view<(ChallengeStatus & { group: string; since: string }) | null>('/api/challenge', { maxAge: 60_000 });
  owed = () => this.view<OwedStatus[]>('/api/owed');
  forecast = () => this.view<{ account: string | null; forecast: Forecast | null }>('/api/forecast');
  notices = () => this.view<Notice[]>('/api/notices');
  payday = () => this.view<{ account: string | null; plan: PaydayPlan | null }>('/api/payday');
  cash = () => this.view<Cash>('/api/cash');
  countCash = (cents: number) => this.write(this.http.put<Cash & { gapCents: number | null }>('/api/cash/count', { cents }));
  dismissNotice = (key: string) => this.write(this.http.post<void>('/api/notices/dismiss', { key }));
  suggest = (note: string) =>
    firstValueFrom(this.http.get<{ group: string | null; category: string | null; name?: string }>('/api/suggest', { params: { note } }));
  meta = () => this.view<Meta>('/api/meta', { maxAge: 60_000 });
  records = (params: Record<string, string>) => this.view<Row[]>('/api/records', { params });
  addRecord = (r: NewRecord) => this.write(this.http.post<Row>('/api/records', r));
  deleteRecord = (id: number, wallet = false) =>
    this.write(this.http.delete<void>(`/api/records/${id}`, wallet ? { params: { wallet: 1 } } : {}));
  possibleDuplicates = () => this.view<{ a: Row; b: Row; hidden?: true }[]>('/api/possible-duplicates');
  decideDuplicate = (a: number, b: number, decision: 'dup' | 'not') =>
    this.write(this.http.post<void>('/api/possible-duplicates', { a, b, decision }));
  cashTopups = () => this.view<{ cashAccountId: string | null; items: Row[] }>('/api/cash-topups');
  cashTopUp = (id: number) => this.write(this.http.post<Row>(`/api/cash-topups/${id}`, {}));
  cashSplits = () => this.view<CashSplits>('/api/cash-splits');
  cashSplit = (id: number, parts: { key: string; cents: number }[], emergencyCents: number) =>
    this.write(this.http.post<{ created: number }>(`/api/cash-splits/${id}`, { parts, emergencyCents }));
  skipCashSplit = (id: number) => this.write(this.http.post<void>(`/api/cash-splits/${id}/skip`, {}));
  unclassified = () => this.view<Unclassified[]>('/api/unclassified');
  bulkGroup = (ids: number[], group: string) => this.write(this.http.post<void>('/api/records/bulk-group', { ids, group }));
  /** Never a kept one: its ticks are saved back whole. */
  monthClose = (month: string) => this.fetch<MonthClose>(`/api/month-close/${month}`);
  setMonthClose = (month: string, done: string[]) => this.write(this.http.put<{ done: string[] }>(`/api/month-close/${month}`, { done }));
  setGroup = (id: number, groupOverride: string | null) =>
    this.write(this.http.patch<Row>(`/api/records/${id}`, { groupOverride }));
  setCore = (id: number, key: string | null) => this.write(this.http.put<Row>(`/api/records/${id}/core`, { key }));
  coreCandidates = (month: string, key: string) =>
    firstValueFrom(this.http.get<CoreCandidates>('/api/core-candidates', { params: { month, key } }));
  addKeyword = (keyword: string, group: string) => this.write(this.http.post('/api/keywords', { keyword, group }));
  config = () => this.cached<Config>('/api/config');
  /** The config to show, maybe an older one. To change it, start from `config()`. */
  shownConfig = () => this.view<Config>('/api/config', { maxAge: 60_000 });
  year = (year: number) => this.view<YearData>(`/api/year/${year}`);
  balanceHistory = () => this.view<BalanceSnap[]>('/api/balances/history');
  saveConfig = (c: Config) => this.write(this.http.put<Config>('/api/config', c));
  accounts = () => this.view<Account[]>('/api/accounts', { maxAge: 60_000 });
  walletCategories = () => this.view<WalletCategory[]>('/api/wallet-categories');
  actuals = () => this.view<Actuals>('/api/actuals');
  setActual = (month: string, key: string, cents: number | null) =>
    this.write(this.http.put<void>(`/api/actuals/${month}`, { [key]: cents }));
  holdings = (kind: 'crypto' | 'etf') => this.view<CryptoData>(`/api/holdings/${kind}`);
  refreshHoldings = (kind: 'crypto' | 'etf') => this.write(this.http.post<CryptoData>(`/api/holdings/${kind}/refresh`, {}));
  importCrypto = (body: { overview: string; transactions: string; tag: string }) =>
    this.write(this.http.post<CryptoData>('/api/crypto/import', body));
  habitLog = (from: string, to: string) => firstValueFrom(this.http.get<{ day: string; habit: string }[]>('/api/habits', { params: { from, to } }));
  setHabit = (day: string, habit: string, done: boolean) =>
    firstValueFrom(done ? this.http.put<void>(`/api/habits/${day}/${habit}`, {}) : this.http.delete<void>(`/api/habits/${day}/${habit}`));
  pushKey = () => firstValueFrom(this.http.get<{ key: string | null }>('/api/push/key'));
  pushSubscribe = (sub: PushSubscriptionJSON) => firstValueFrom(this.http.post<void>('/api/push/subscribe', sub));
  pushUnsubscribe = (endpoint: string) => firstValueFrom(this.http.delete<void>('/api/push/subscribe', { body: { endpoint } }));
  sync = () => this.write(this.http.post<SyncJob>('/api/sync', {}));
  syncStatus = () => firstValueFrom(this.http.get<SyncJob>('/api/sync'));
}
