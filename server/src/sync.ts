import { createHash } from 'node:crypto';
import { db, getConfig, requireWalletCurrency, tx } from './db.ts';
import { getWithRev, post, RetryAfterError, secret, TransientError } from './wallet.ts';
import { runPipeline } from './pipeline.ts';
import { fetchCryptoQuotes, fetchEtfMarket, rateToEur, saveHoldingQuotes, UPSERT_ACCOUNT, UPSERT_SNAPSHOT, type Quotes } from './holdings.ts';
import { toDelete } from './reconcile.ts';
import { toCents } from '../../shared/src/money.ts';
import { athensDay } from '../../shared/src/month.ts';
import { merchantOf } from '../../shared/src/insights.ts';
import type { SyncJob } from '../../shared/src/sync-job.ts';
import { perDatabase, runtimeEnv, type SyncController } from './runtime.ts';

type Stage = 'accounts' | 'categories' | 'records' | 'edited' | 'deletions' | 'crypto' | 'etf' | 'pipeline';
type Cursor = {
  stage: Stage;
  full: boolean;
  startedAt: string;
  start: string;
  end: string;
  offset?: number;
  windowFrom: string;
  /** Wallet's change revision when this sync began; unset when it cannot be trusted. */
  rev?: string;
  retries?: number;
  skipped?: string[];
  deleteFrom?: string;
  /** Ids listed by the current deletion pass. */
  seen?: string[];
  /** Local ids the first pass did not list: only a second pass may delete them. */
  missing?: string[];
  quotes?: Quotes;
  quoteIndex?: number;
  pendingEtf?: { symbol: string; price: number; prevClose: number; currency: string };
  inserted: number;
  updated: number;
  deleted: number;
  warnings?: string[];
};

// Pricing is best-effort: a failed quote source must not block classification.
const priceFailed = (cursor: Cursor, kind: string, error: unknown): void => {
  const message = (error as Error).message;
  console.error(`${kind} prices failed: ${message}`);
  (cursor.warnings ??= []).push(`${kind} prices failed: ${message}`);
};

const IDLE: SyncJob = { status: 'idle', inserted: 0, updated: 0, deleted: 0 };
const state = (key: string): string | undefined =>
  (db.prepare('SELECT value FROM sync_state WHERE key=?').get(key) as { value: string } | undefined)?.value;
const putState = (key: string, value: string): void => {
  db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run(key, value);
};
const deleteState = (key: string): void => {
  db.prepare('DELETE FROM sync_state WHERE key=?').run(key);
};
const readJob = (): SyncJob => {
  const raw = state('sync_job');
  return raw ? JSON.parse(raw) as SyncJob : IDLE;
};
const writeJob = (job: SyncJob): void => putState('sync_job', JSON.stringify(job));
const readCursor = (): Cursor | undefined => {
  const raw = state('sync_cursor');
  return raw ? JSON.parse(raw) as Cursor : undefined;
};
const runningJob = (cursor: Cursor, extra: Partial<SyncJob> = {}): SyncJob => ({
  status: 'running', inserted: cursor.inserted, updated: cursor.updated, deleted: cursor.deleted, ...extra,
});
const checkpoint = (cursor: Cursor, job = runningJob(cursor)): void => {
  putState('sync_cursor', JSON.stringify(cursor));
  writeJob(job);
};

const day = (d: Date): string => d.toISOString().slice(0, 10);
const nextWindow = (from: string, end: string): string =>
  day(new Date(Math.min(Date.UTC(new Date(from).getUTCFullYear() + 1, 0, 1), Date.parse(end))));

// API has no payment type: bank-feed records are TRANSFER, phone entries MOBILE_PAYMENT, rest CASH.
const paymentType = (r: any): string =>
  r.source === 'backend' || r.accountIsBankSync ? 'TRANSFER' : r.source === 'android' || r.source === 'ios' ? 'MOBILE_PAYMENT' : 'CASH';

export const CATEGORY_ALIAS: Record<string, string> = {
  'Restaurants & fast food': 'Restaurant, fast-food', 'Bar cafe': 'Bar, cafe', 'Holidays, trips, hotels': 'Holiday, trips, hotels',
  'Unknown expense': 'Unknown Expense', 'Phone, cell phones': 'Phone, cell phone', 'Electronics & accessories': 'Electronics, accessories',
  'Home & garden': 'Home, garden', 'Energy & utilities': 'Energy, utilities', Drugstore: 'Drug-store, chemist',
  'Charges, fees': 'Charges, Fees', 'Health care & doctor': 'Health care, doctor', 'Wellness & beauty': 'Wellness, beauty',
  'Gifts & joy': 'Gifts, joy', 'Education & development': 'Education, development',
  'Books, audio, subscription': 'Books, audio, subscriptions', 'Fin. investments': 'Financial investments',
};

/** Column values of one Wallet record; throws when it has no usable id, euro amount or date. */
function toRow(r: any): (string | number)[] {
  const c = r.convertedAmount;
  const eur = c?.currencyCode === 'EUR' && c.value != null ? c.value : r.amount?.currencyCode === 'EUR' ? r.amount.value : null;
  if (!Number.isFinite(eur)) throw new Error('no EUR amount for record');
  if (!r.id || !r.recordDate) throw new Error('record without id or date');
  const group = r.category?.group?.name;
  // only what queries read through json_extract, so that fields Wallet adds do not count as changes
  const slim = {
    recordState: r.recordState,
    transfer: r.transfer ? { type: r.transfer.type, mirrorRecord: r.transfer.mirrorRecord && { id: r.transfer.mirrorRecord.id } } : undefined,
    category: group === undefined ? undefined : { group: { name: group } },
  };
  return [
    r.id, r.accountName, CATEGORY_ALIAS[r.category?.name] ?? r.category?.name ?? '', toCents(eur), r.recordType === 'income' ? 'Income' : 'Expenses',
    paymentType(r), r.note ?? '', r.counterParty ?? '', new Date(r.recordDate).toISOString(), JSON.stringify(slim),
  ];
}

// compared as values, not as JSON text: rows saved with the whole record stay as they are
const compared = (from: string): string => `(${['account', 'category', 'amount_cents', 'type', 'payment_type', 'note', 'payee', 'date_utc'].map((c) => `${from}.${c}`).join(', ')},
  ${from}.raw_json ->> '$.recordState', ${from}.raw_json -> '$.transfer' IS NULL, ${from}.raw_json ->> '$.transfer.type',
  ${from}.raw_json ->> '$.transfer.mirrorRecord.id', ${from}.raw_json ->> '$.category.group.name')`;
const UPSERT_RECORD = `INSERT INTO records (source, ext_id, account, category, amount_cents, type, payment_type, note, payee, date_utc, raw_json)
  VALUES ('api', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(ext_id) DO UPDATE SET account=excluded.account, category=excluded.category, amount_cents=excluded.amount_cents,
    type=excluded.type, payment_type=excluded.payment_type, note=excluded.note, payee=excluded.payee, date_utc=excluded.date_utc,
    raw_json=excluded.raw_json
  WHERE source='api' AND ${compared('records')} IS NOT ${compared('excluded')}`;

const isStored = (extId: string): boolean => !!db.prepare('SELECT 1 FROM records WHERE ext_id=?').get(extId);

function writeRow(row: (string | number)[]): 'inserted' | 'updated' | 'same' {
  const had = isStored(row[0] as string);
  const changes = db.prepare(UPSERT_RECORD).run(...row).changes;
  return !changes ? 'same' : had ? 'updated' : 'inserted';
}

/** Stores one Wallet record. Statements resolve against current runtime DB on every call. */
export function insertApiRecord(r: any): 'inserted' | 'updated' | 'same' {
  requireWalletCurrency();
  return writeRow(toRow(r));
}

// One unusable record is skipped and counted; a database error still fails the sync.
function storePage(cursor: Cursor, records: any[]): void {
  requireWalletCurrency();
  for (const record of records) {
    let row;
    try {
      row = toRow(record);
    } catch {
      const id: string = record?.id ?? '';
      if (!(cursor.skipped ??= []).includes(id)) cursor.skipped.push(id);
      continue;
    }
    const outcome = writeRow(row);
    if (outcome === 'same') continue;
    cursor[outcome]++;
    putState('pipeline_dirty', '1');
  }
}

type Choice = { id: number; account: string; amount_cents: number; type: string; note: string; date_utc: string; group_override: string | null; key: string | null; state: string | null };
const CHOICE = `SELECT id, account, amount_cents, type, note, date_utc, group_override, json_extract(raw_json, '$.recordState') AS state,
  (SELECT key FROM core_links WHERE record_id=records.id) AS key FROM records`;

// Wallet replaces a pending record with a settled one under a new id: the user's choices move to it.
function carryChoices(extId: string): void {
  const old = db.prepare(`${CHOICE} WHERE source='api' AND ext_id=?`).get(extId) as Choice | undefined;
  if (old?.state !== 'uncleared' || (old.group_override === null && old.key === null)) return;
  const at = Date.parse(old.date_utc);
  const merchant = merchantOf(old.note);
  const other = (r: Choice) => Number(merchantOf(r.note) !== merchant);
  const distance = (r: Choice) => Math.abs(Date.parse(r.date_utc) - at);
  const next = (db.prepare(`${CHOICE} WHERE source='api' AND id>? AND account=? AND amount_cents=? AND type=? AND ${SETTLED}
      AND date_utc>=? AND date_utc<=? AND group_override IS NULL AND id NOT IN (SELECT record_id FROM core_links)`)
    .all(old.id, old.account, old.amount_cents, old.type, new Date(at - 864e5).toISOString(), new Date(at + 8 * 864e5).toISOString()) as Choice[])
    .sort((a, b) => other(a) - other(b) || distance(a) - distance(b))[0];
  if (!next) return;
  if (old.group_override !== null) db.prepare('UPDATE records SET group_override=? WHERE id=?').run(old.group_override, next.id);
  if (old.key !== null) db.prepare('INSERT INTO core_links (record_id, key) VALUES (?, ?)').run(next.id, old.key);
}

function removeRecords(cursor: Cursor, extIds: string[]): void {
  const delDecision = db.prepare("DELETE FROM dup_decisions WHERE a IN (SELECT id FROM records WHERE ext_id=?) OR b IN (SELECT id FROM records WHERE ext_id=?)");
  const delLink = db.prepare('DELETE FROM core_links WHERE record_id IN (SELECT id FROM records WHERE ext_id=?)');
  const del = db.prepare("DELETE FROM records WHERE source='api' AND ext_id=?");
  for (const id of extIds) {
    carryChoices(id);
    delDecision.run(id, id);
    delLink.run(id);
    cursor.deleted += Number(del.run(id).changes);
    putState('pipeline_dirty', '1');
  }
}

// Wallet's revision is remembered only here, once everything it covers has been stored and compared.
function finishDeletions(cursor: Cursor, trusted = true): void {
  if (trusted && cursor.rev !== undefined) putState('wallet_rev', cursor.rev);
  else deleteState('wallet_rev');
  if (trusted && cursor.full) putState('last_full', cursor.startedAt);
  cursor.stage = 'crypto';
  delete cursor.offset; delete cursor.seen; delete cursor.missing;
}

// ATM withdrawals not yet paired as a Wallet transfer to Cash, from either side of the pair.
export const UNPAIRED_ATM = `source='api' AND grp='Cash withdrawal' AND type='Expenses' AND is_dup=0 AND account<>'Cash'
  AND json_extract(raw_json, '$.transfer') IS NULL
  AND ext_id NOT IN (SELECT json_extract(raw_json, '$.transfer.mirrorRecord.id') FROM records WHERE json_extract(raw_json, '$.transfer') IS NOT NULL)`;
// Pending records can still change or vanish, so nothing acts on them. No state (not from the API) counts as settled.
export const SETTLED = `COALESCE(json_extract(raw_json, '$.recordState'), 'cleared') IN ('cleared','reconciled')`;
export const cashAccount = () => db.prepare("SELECT id, currency FROM accounts WHERE name='Cash'").get() as { id: string; currency: string } | undefined;

type Withdrawal = { extId: string; cents: number; dateUtc: string };
const adding = perDatabase(() => new Set<string>());

/** Creates the Cash side of the transfer in Wallet, paired to the existing ATM record. */
export async function createCashSide(w: Withdrawal, accountId: string): Promise<{ extId: string } | { error: string }> {
  const busy = adding();
  if (busy.has(w.extId)) return { error: 'already being added' };
  busy.add(w.extId);
  try {
    // claimed before the await: the automatic step never tries a withdrawal twice, nor recreates what the user deleted
    db.prepare('INSERT OR IGNORE INTO cash_topups (ext_id) VALUES (?)').run(w.extId);
    const payload = { accountId, amount: { value: -w.cents / 100, currencyCode: 'EUR' }, recordDate: w.dateUtc, transfer: { pairingMode: 'existing', recordId: w.extId } };
    let result: any;
    try {
      result = (await post('/v1/api/records', [payload])).results?.[0];
    } catch (e) {
      return { error: (e as Error).message };
    }
    if (!result?.success || !result.record) return { error: String(result?.error ?? 'no result').slice(0, 120) };
    insertApiRecord(result.record);
    // the Cash side is Income in Wallet; keep it out of income and spending
    db.prepare("UPDATE records SET created_in_app=1, group_override='Cash withdrawal' WHERE ext_id=?").run(result.record.id);
    // balances were read before this record existed; the next sync replaces the sum with Wallet's own
    db.prepare('UPDATE accounts SET balance_cents=balance_cents-? WHERE id=?').run(w.cents, accountId);
    runPipeline();
    return { extId: result.record.id };
  } finally {
    busy.delete(w.extId);
  }
}

// Recent withdrawals only, so old history is not mass-created. Skipped when the Cash side looks already entered by hand.
async function autoCashTopups(): Promise<number> {
  const cash = cashAccount();
  if (runtimeEnv().DEMO === '1' || getConfig().currency !== 'EUR' || cash?.currency !== 'EUR') return 0;
  const rows = db.prepare(
    `SELECT ext_id AS extId, amount_cents AS cents, date_utc AS dateUtc FROM records AS w WHERE ${UNPAIRED_ATM} AND ${SETTLED} AND date_utc>=?
       AND NOT EXISTS (SELECT 1 FROM records d WHERE d.dup_of=w.id AND json_extract(d.raw_json, '$.transfer') IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM records c WHERE c.account='Cash' AND c.type='Income' AND c.amount_cents=-w.amount_cents
         AND abs(julianday(c.date_utc) - julianday(w.date_utc)) <= 3 AND json_extract(c.raw_json, '$.transfer') IS NULL
         AND c.ext_id NOT IN (SELECT json_extract(raw_json, '$.transfer.mirrorRecord.id') FROM records WHERE json_extract(raw_json, '$.transfer') IS NOT NULL))`,
  ).all(new Date(Date.now() - 7 * 864e5).toISOString()) as Withdrawal[];
  let failed = 0;
  for (const w of rows) {
    if (db.prepare('SELECT 1 FROM cash_topups WHERE ext_id=?').get(w.extId)) continue;
    if ('error' in await createCashSide(w, cash.id)) failed++;
  }
  return failed;
}

export const beginSync = (full = false): SyncJob => {
  requireWalletCurrency();
  const current = readJob();
  if (current.status === 'running' && readCursor()) return current;
  const startedAt = new Date().toISOString();
  const lastFull = state('last_full');
  full ||= !lastFull || Date.parse(startedAt) - Date.parse(lastFull) > 7 * 864e5;
  const lastDate = state('last_date');
  const start = lastDate ? day(new Date(Date.parse(lastDate) - 8 * 864e5)) : '2017-01-01';
  const cursor: Cursor = {
    stage: 'accounts', full, startedAt, start, end: day(new Date(Date.now() + 864e5)), windowFrom: start,
    inserted: 0, updated: 0, deleted: 0,
  };
  const job = runningJob(cursor);
  tx(() => checkpoint(cursor, job));
  return job;
};

const page = async (path: string, key: string, params: Record<string, string | number | string[]>, offset?: number) => {
  const { data, rev, syncing } = await getWithRev(path, { ...params, limit: 200, offset: offset ?? 0 });
  return { rows: (data[key] ?? []) as any[], next: typeof data.nextOffset === 'number' ? data.nextOffset as number : undefined, rev: syncing ? undefined : rev };
};

/** Performs at most `maxRequests` outbound calls and persists after every page/price. */
export async function runSyncStep({ maxRequests = 20 }: { maxRequests?: number } = {}): Promise<SyncJob> {
  let cursor = readCursor();
  if (!cursor || readJob().status !== 'running') return readJob();
  const delayed = readJob().nextRetryAt;
  if (delayed && Date.parse(delayed) > Date.now()) return readJob();
  if (delayed) tx(() => checkpoint(cursor!));
  let requests = 0;

  try {
    while (requests < maxRequests) {
      if (cursor.stage === 'accounts') {
        const result = await page('/v1/api/accounts', 'accounts', {}, cursor.offset); requests++;
        tx(() => {
          const snap = db.prepare(UPSERT_SNAPSHOT);
          const up = db.prepare(UPSERT_ACCOUNT);
          for (const a of result.rows) {
            const balance = a.balance?.currentBalance;
            up.run(a.id, a.name, balance == null ? null : toCents(balance), a.currencyCode, cursor!.startedAt);
            if (balance != null) snap.run(athensDay(), a.name, toCents(balance));
          }
          if (cursor!.offset === undefined) cursor!.rev = result.rev;
          cursor!.offset = result.next;
          if (result.next === undefined) {
            // nothing changed in Wallet since the last complete sync: only the balances needed reading
            const quiet = !cursor!.full && cursor!.rev !== undefined && cursor!.rev === state('wallet_rev');
            cursor!.stage = quiet ? 'crypto' : 'categories';
            delete cursor!.offset;
          }
          checkpoint(cursor!);
        });
        continue;
      }
      if (cursor.stage === 'categories') {
        const result = await page('/v1/api/categories', 'categories', {}, cursor.offset); requests++;
        tx(() => {
          const up = db.prepare(`INSERT INTO categories (id, name, parent) VALUES (?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name, parent=excluded.parent WHERE name IS NOT excluded.name OR parent IS NOT excluded.parent`);
          for (const c of result.rows) up.run(c.id, CATEGORY_ALIAS[c.name] ?? c.name, c.group?.name ?? c.parentName ?? '');
          cursor!.offset = result.next;
          if (result.next === undefined) { cursor!.stage = 'records'; delete cursor!.offset; }
          checkpoint(cursor!);
        });
        continue;
      }
      if (cursor.stage === 'records') {
        if (cursor.windowFrom >= cursor.end) {
          cursor.stage = 'edited'; delete cursor.offset; tx(() => checkpoint(cursor!)); continue;
        }
        const to = nextWindow(cursor.windowFrom, cursor.end);
        const result = await page('/v1/api/records', 'records', {
          recordDate: [`gte.${cursor.windowFrom}`, `lt.${to}`], convertTo: 'EUR', sortBy: '+recordDate',
        }, cursor.offset); requests++;
        tx(() => {
          storePage(cursor!, result.rows);
          cursor!.offset = result.next;
          if (result.next === undefined) {
            putState('last_date', day(new Date(Math.min(Date.parse(to), Date.now()))));
            cursor!.windowFrom = to;
            delete cursor!.offset;
          }
          checkpoint(cursor!);
        });
        continue;
      }
      if (cursor.stage === 'edited') {
        const since = state('last_updated_at');
        if (!since) {
          putState('last_updated_at', cursor.startedAt); cursor.stage = 'deletions'; tx(() => checkpoint(cursor!)); continue;
        }
        const result = await page('/v1/api/records', 'records', {
          // ten minutes early: Wallet's clock and ours need not agree
          updatedAt: `gte.${new Date(Date.parse(since) - 600_000).toISOString()}`, recordDate: 'gte.2017-01-01', convertTo: 'EUR',
        }, cursor.offset); requests++;
        tx(() => {
          storePage(cursor!, result.rows);
          cursor!.offset = result.next;
          if (result.next === undefined) {
            putState('last_updated_at', cursor!.startedAt);
            cursor!.stage = 'deletions'; delete cursor!.offset;
          }
          checkpoint(cursor!);
        });
        continue;
      }
      if (cursor.stage === 'deletions') {
        // also restarts a stage saved by earlier code, which listed in another order
        if (cursor.seen === undefined) {
          cursor.deleteFrom = cursor.full
            ? (db.prepare("SELECT MIN(date_utc) AS d FROM records WHERE source='api'").get() as { d: string | null }).d?.slice(0, 10) ?? ''
            : day(new Date(Date.now() - 90 * 864e5));
          cursor.seen = [];
          delete cursor.offset;
          tx(() => checkpoint(cursor!));
        }
        if (!cursor.deleteFrom) { tx(() => { finishDeletions(cursor!); checkpoint(cursor!); }); continue; }
        // oldest first: records added while paging go to the end and shift nothing
        const result = await page('/v1/api/records', 'records', {
          recordDate: `gte.${cursor.deleteFrom}`, convertTo: 'EUR', sortBy: '+recordDate',
        }, cursor.offset); requests++;
        tx(() => {
          // records the other stages missed arrive here
          storePage(cursor!, result.rows.filter((record) => !isStored(record.id)));
          cursor!.seen!.push(...result.rows.map((record) => record.id));
          cursor!.offset = result.next;
          if (result.next === undefined) {
            const candidates = cursor!.missing
              ?? (db.prepare("SELECT ext_id FROM records WHERE source='api' AND date_utc >= ?").all(cursor!.deleteFrom) as { ext_id: string }[]).map((r) => r.ext_id);
            const gone = toDelete(candidates, new Set(cursor!.seen));
            if (gone.length && !cursor!.missing) {
              // a record deleted in Wallet mid-list shifts another past a page edge: list once more before deleting
              cursor!.missing = gone;
              cursor!.seen = [];
              delete cursor!.offset;
            } else {
              removeRecords(cursor!, gone);
              finishDeletions(cursor!, !candidates.length || !!cursor!.seen!.length);
            }
          }
          checkpoint(cursor!);
        });
        continue;
      }
      if (cursor.stage === 'crypto') {
        try {
        const holdings = getConfig().investing.crypto;
        const key = secret('COINMARKETCAP_API_KEY');
        if (key && holdings.length) {
          const symbols = [...new Set(holdings.map((h) => h.symbol.toUpperCase()))];
          const quotes = await fetchCryptoQuotes(key, symbols); requests++;
          saveHoldingQuotes('crypto', quotes);
        } else if (!holdings.length) saveHoldingQuotes('crypto', {});
        } catch (error) { priceFailed(cursor, 'crypto', error); }
        cursor.stage = 'etf'; cursor.quotes = {}; cursor.quoteIndex = 0; tx(() => checkpoint(cursor!));
        continue;
      }
      if (cursor.stage === 'etf') {
        try {
        const holdings = getConfig().investing.etfs;
        const symbols = [...new Set(holdings.map((h) => h.symbol.toUpperCase()))];
        const index = cursor.quoteIndex ?? 0;
        if (index >= symbols.length) {
          saveHoldingQuotes('etf', cursor.quotes ?? {});
          cursor.stage = 'pipeline'; delete cursor.quotes; delete cursor.quoteIndex; delete cursor.pendingEtf;
          tx(() => checkpoint(cursor!)); continue;
        }
        if (!cursor.pendingEtf) {
          cursor.pendingEtf = { symbol: symbols[index], ...await fetchEtfMarket(symbols[index]) }; requests++;
          tx(() => checkpoint(cursor!));
          if (requests >= maxRequests) break;
        }
        const pending = cursor.pendingEtf;
        const rate = pending.currency === 'EUR' ? 1 : await rateToEur(pending.currency);
        if (pending.currency !== 'EUR') requests++;
        cursor.quotes![pending.symbol] = { price: pending.price * rate, pct24h: pending.price / pending.prevClose * 100 - 100 };
        cursor.quoteIndex = index + 1; delete cursor.pendingEtf;
        tx(() => checkpoint(cursor!));
        continue;
        } catch (error) {
          priceFailed(cursor, 'etf', error);
          cursor.stage = 'pipeline'; delete cursor.quotes; delete cursor.quoteIndex; delete cursor.pendingEtf;
          tx(() => checkpoint(cursor!)); continue;
        }
      }
      // the counters cover a cursor saved before the dirty flag existed
      const sig = configSig();
      if (state('pipeline_dirty') || state('pipeline_sig') !== sig || cursor.inserted || cursor.updated || cursor.deleted) {
        runPipeline();
        try {
          if (await autoCashTopups()) throw new Error('Wallet did not confirm');
        } catch (error) {
          // never fails the sync; no error detail, which could echo record data
          const message = 'adding ATM cash to Cash failed, check the Inbox';
          console.error(message);
          (cursor.warnings ??= []).push(message);
        }
        tx(() => { putState('pipeline_sig', sig); deleteState('pipeline_dirty'); });
      }
      const skipped = cursor.skipped?.length;
      if (skipped) (cursor.warnings ??= []).push(`${skipped} payment${skipped === 1 ? '' : 's'} skipped: no usable euro amount or date`);
      const done: SyncJob = { status: 'succeeded', inserted: cursor.inserted, updated: cursor.updated, deleted: cursor.deleted, ...(cursor.warnings && { warnings: cursor.warnings }) };
      tx(() => { putState('last_sync', new Date().toISOString()); deleteState('sync_cursor'); writeJob(done); });
      return done;
    }
    return readJob();
  } catch (error) {
    const retryAt = error instanceof RetryAfterError ? error.retryAt
      : error instanceof TransientError && (cursor.retries = (cursor.retries ?? 0) + 1) <= 3 ? new Date(Date.now() + 60_000).toISOString()
      : undefined;
    if (retryAt) {
      const job = runningJob(cursor, { nextRetryAt: retryAt });
      tx(() => checkpoint(cursor!, job));
      return job;
    }
    const failed: SyncJob = { status: 'failed', inserted: cursor.inserted, updated: cursor.updated, deleted: cursor.deleted, error: (error as Error).message };
    tx(() => { deleteState('sync_cursor'); writeJob(failed); });
    return failed;
  }
}

// Classification also depends on the config; records the sync changes set pipeline_dirty.
const configSig = (): string =>
  createHash('sha256').update((db.prepare('SELECT json FROM config WHERE id=1').get() as { json: string }).json).digest('hex');

export async function sync({ full = false } = {}): Promise<{ inserted: number; updated: number; deleted: number }> {
  beginSync(full);
  while (readJob().status === 'running') {
    const job = await runSyncStep();
    const retryAt = job.nextRetryAt;
    if (retryAt) await new Promise((resolve) => setTimeout(resolve, Math.max(0, Date.parse(retryAt) - Date.now())));
  }
  const job = readJob();
  if (job.status === 'failed') throw new Error(job.error);
  return { inserted: job.inserted, updated: job.updated, deleted: job.deleted };
}

const running = perDatabase(() => ({ job: undefined as ReturnType<typeof sync> | undefined }));
export const syncOnce = (): ReturnType<typeof sync> => {
  const state = running();
  return (state.job ??= sync().finally(() => (state.job = undefined)));
};
export const lastSync = (): string | null => state('last_sync') ?? null;

export const localSyncController: SyncController = {
  start: () => {
    const job = beginSync();
    if (job.status === 'running' && !running().job) void syncOnce().catch(() => undefined);
    return job;
  },
  status: readJob,
};

if (import.meta.main) await sync({ full: process.argv.includes('--full') });
