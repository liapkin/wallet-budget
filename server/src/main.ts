import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { db, getConfig, setConfig, currencyLocked, tx } from './db.ts';
import { memo, stored } from './memo.ts';
import { activeSource, baseRows, runPipeline, bigBuys, incomeByMonth, spendSummary, sqlOrder, toRec } from './pipeline.ts';
import { CATEGORY_ALIAS, SETTLED, UNPAIRED_ATM, cashAccount, createCashSide, insertApiRecord, lastSync, localSyncController } from './sync.ts';
import { del, post } from './wallet.ts';
import { startScheduler } from './scheduler.ts';
import { importCrypto, refreshHoldings } from './holdings.ts';
import { walletPayload } from './wallet-payload.ts';
import { dietConfigError } from './diet-config.ts';
import { habitsConfigError } from './habits-config.ts';
import { questions, type AskRow, type Question } from '../../shared/src/ask.ts';
import { yearlyConfigError } from './yearly-config.ts';
import { owedConfigError } from './owed-config.ts';
import { autoplanConfigError } from './autoplan-config.ts';
import { capsConfigError } from './caps-config.ts';
import { IS_SPLIT, accountRows, cashCount, challengeOutlook, coreKeys, dismissNotice, forecastOutlook, highlightsOutlook, linkedByMonth, monthCloseOutlook, monthGroupSpend, monthTyped, monthly, owedOutlook, noticesOutlook, paydayOutlook, pocketCents, suggest, suggestsLine, yearlyOutlook } from './outlook.ts';
import { athensDay, athensLocalToUtc, athensMonth } from '../../shared/src/month.ts';
import { capsFor, cashLines, suggestSplit, type Linked } from '../../shared/src/budget.ts';
import { pairKey, possibleDuplicates, suggestGroup, yearReview } from '../../shared/src/insights.ts';
import { unsure } from '../../shared/src/learn.ts';
import { toCents } from '../../shared/src/money.ts';
import { isPocket } from '../../shared/src/cash.ts';
import { doubtful } from '../../shared/src/dedupe.ts';
import { holdingsSummary, type CryptoQuotes } from '../../shared/src/crypto.ts';
import type { Config } from '../../shared/src/types.ts';
import { currentRuntime, perDatabase, runtimeEnv } from './runtime.ts';

const isDemo = (): boolean => runtimeEnv().DEMO === '1';
export const app = express();

const LOCAL = new Set(['127.0.0.1', 'localhost']);
// Blocks DNS rebinding (Host) and cross-site browser requests (Origin) against the unauthenticated API.
export function localOnly(req: Request, res: Response, next: NextFunction) {
  if (currentRuntime()?.env.HOSTED === '1') return void next();
  const origin = req.headers.origin;
  let originHost: string | undefined;
  try {
    originHost = origin === undefined ? undefined : new URL(origin).hostname;
  } catch {
    originHost = '';
  }
  if (!LOCAL.has(req.hostname) || (originHost !== undefined && !LOCAL.has(originHost))) return void res.status(403).json({ error: 'forbidden' });
  next();
}
app.use(localOnly);
app.use(express.json({ limit: '256kb' }));

class BadRequest extends Error {}
const bad = (msg: string): never => {
  throw new BadRequest(msg);
};
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const SELECT = `SELECT id, source, account, category, amount_cents AS amountCents, type, payment_type AS paymentType,
  note, date_utc AS dateUtc, created_in_app AS createdInApp, group_override AS groupOverride, is_dup AS isDup, dup_of AS dupOf, grp, month,
  (SELECT key FROM core_links WHERE core_links.record_id=records.id AND NOT ${IS_SPLIT}) AS coreKey FROM records`;
const present = (r: any) => ({ ...r, isDup: !!r.isDup, createdInApp: !!r.createdInApp, coreKey: coreKeys().has(r.coreKey) ? r.coreKey : null });
const getRecord = (id: unknown) => {
  const r = db.prepare(`${SELECT} WHERE id=?`).get(Number(id));
  return r ? present(r) : undefined;
};

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/config', (req, res) => {
  res.json(getConfig());
});

const OPTIONAL_CONFIG = new Set(['autoplan', 'owed', 'challenge', 'currency', 'habits', 'yearlyBills', 'weeklySummary', 'limitAlerts', 'billReminders', 'paydayAlert', 'askOnPhone', 'cashButtons']);

export function updateConfig(req: Request, res: Response) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) bad('config must be an object');
  for (const k of Object.keys(getConfig())) if (!OPTIONAL_CONFIG.has(k) && !(k in body)) bad(`missing config key: ${k}`);
  for (const k of ['billReminders', 'paydayAlert', 'askOnPhone']) if (body[k] !== undefined && typeof body[k] !== 'boolean') bad(`${k} must be true or false`);
  const { cashButtons } = body;
  if (cashButtons !== undefined) {
    if (!Array.isArray(cashButtons) || cashButtons.length > 12) bad('cashButtons must be an array of at most 12');
    for (const b of cashButtons) {
      const label = typeof b?.label === 'string' ? b.label.trim() : '';
      if (!label || label.length > 60) bad('cash button label must be 1 to 60 characters');
      if (!Number.isSafeInteger(b.cents) || b.cents <= 0) bad('cash button cents must be a positive integer');
    }
  }
  const planError = autoplanConfigError(body.autoplan);
  if (planError) bad(planError);
  const owedError = owedConfigError(body.owed);
  if (owedError) bad(owedError);
  const { challenge } = body;
  if (challenge !== undefined) {
    if (!challenge || !body.wallet?.groups?.includes(challenge.group)) bad('challenge group must be a known group');
    if (typeof challenge.since !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(challenge.since) || new Date(challenge.since).getUTCDay() !== 1) bad('challenge must start on a Monday');
  }
  const dietError = dietConfigError(body.diet);
  if (dietError) bad(dietError);
  const habitsError = habitsConfigError(body.habits);
  if (habitsError) bad(habitsError);
  const yearlyError = yearlyConfigError(body.yearlyBills, body.weeklySummary);
  if (yearlyError) bad(yearlyError);
  const capsError = capsConfigError(body.caps, body.wallet?.groups, body.limitAlerts);
  if (capsError) bad(capsError);
  try {
    setConfig(body as Config);
  } catch (e) {
    bad((e as Error).message);
  }
  runPipeline();
  res.json(getConfig());
}

app.put('/api/config', updateConfig);

const scope = () => ({ sql: "source IN (?, 'manual')", args: [activeSource()] });

export const getMeta = () => {
  const col = (c: 'account' | 'month', order: typeof sqlOrder) =>
    stored(`meta:${c}`, () => [...new Set(baseRows().map((r) => r[c]))].sort(order));
  const cfg = getConfig();
  const { groups, excludedGroups } = cfg.wallet;
  return { demo: isDemo(), currency: cfg.currency, currencyLocked: isDemo() || currencyLocked(), groups, excludedGroups, accounts: col('account', sqlOrder), months: col('month', (a, b) => sqlOrder(b, a)), lastSync: lastSync(), completeFrom: cfg.wallet.completeFrom ?? null, ...(runtimeEnv().HOSTED === '1' && { demoSwitch: true }), ...(runtimeEnv().VOICE === '1' && { voice: true }) };
};

app.get('/api/meta', (req, res) => {
  res.json(getMeta());
});

app.get('/api/summary', (req, res) => {
  res.json({ spend: spendSummary(), income: incomeByMonth(), big: bigBuys(), linked: linkedByMonth() });
});

const holdingsPayload = (kind: 'crypto' | 'etf') => {
  const latest: CryptoQuotes = {};
  // a refresh writes all quotes of a kind under one timestamp, so the newest one holds every current price
  const rows = db.prepare(`SELECT ts, symbol, price_cents, pct24h FROM crypto_snapshots
    WHERE kind = ? AND ts = (SELECT MAX(ts) FROM crypto_snapshots WHERE kind = ?)`).all(kind, kind) as
    { ts: string; symbol: string; price_cents: number; pct24h: number }[];
  for (const r of rows) latest[r.symbol] = { priceCents: r.price_cents, pct24h: r.pct24h };
  const cfg = getConfig().investing;
  return {
    summary: holdingsSummary(kind === 'crypto' ? cfg.crypto : cfg.etfs, latest),
    updatedAt: rows[0]?.ts ?? null,
  };
};

app.get('/api/holdings/:kind', (req, res) => {
  const { kind } = req.params;
  if (kind !== 'crypto' && kind !== 'etf') bad('kind must be crypto or etf');
  res.json(holdingsPayload(kind as 'crypto' | 'etf'));
});

const refreshing = perDatabase(() => new Map<string, Promise<void>>());
app.post('/api/holdings/:kind/refresh', async (req, res, next) => {
  try {
    if (isDemo()) bad('Disabled in demo mode');
    const { kind } = req.params;
    if (kind !== 'crypto' && kind !== 'etf') bad('kind must be crypto or etf');
    const jobs = refreshing();
    let job = jobs.get(kind);
    if (!job) jobs.set(kind, (job = refreshHoldings(kind as 'crypto' | 'etf').finally(() => jobs.delete(kind))));
    try {
      await job;
    } catch (e) {
      bad((e as Error).message);
    }
    res.json(holdingsPayload(kind as 'crypto' | 'etf'));
  } catch (e) {
    next(e);
  }
});

app.post('/api/crypto/import', async (req, res, next) => {
  try {
    if (isDemo()) bad('Disabled in demo mode');
    const { overview, transactions } = req.body ?? {};
    if (typeof overview !== 'string' || !overview.trim() || typeof transactions !== 'string' || !transactions.trim()) bad('overview and transactions must be non-empty strings');
    const tag = str(req.body.tag) || 'Main';
    if (tag.length > 40) bad('tag must be at most 40 characters');
    try {
      await importCrypto({ overview, transactions, tag });
    } catch (e) {
      bad((e as Error).message);
    }
    res.json(holdingsPayload('crypto'));
  } catch (e) {
    next(e);
  }
});

app.get('/api/records', (req, res) => {
  const s = scope();
  const where = [s.sql];
  const args: string[] = [...s.args];
  for (const [q, col] of [['month', 'month'], ['group', 'grp'], ['account', 'account']] as const) {
    const v = req.query[q];
    if (v === undefined || v === '') continue;
    if (typeof v !== 'string') bad(`invalid ${q}`);
    where.push(`${col}=?`);
    args.push(v as string);
  }
  const year = req.query.year;
  if (year !== undefined && year !== '') {
    if (typeof year !== 'string' || !/^\d{4}$/.test(year)) bad('invalid year');
    where.push('month LIKE ?');
    args.push(`${year}-%`);
  }
  const rows = memo(`records:${JSON.stringify(req.query)}`, () =>
    db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY date_utc DESC, id DESC`).all(...args).map(present));
  res.json(rows);
});

app.post('/api/records', async (req, res, next) => {
  try {
    await createRecord(req, res);
  } catch (e) {
    next(e);
  }
});

export async function createRecord(req: Request, res: Response) {
  const { date, amount, note, category, type = 'Expenses', account, toWallet, accountId, categoryId } = req.body ?? {};
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(str(date));
  if (!m) bad('date must be YYYY-MM-DDTHH:mm');
  if (type !== 'Expenses' && type !== 'Income') bad('type must be Expenses or Income');
  const value = typeof amount === 'string' && amount.trim() !== '' ? Number(amount.replace(',', '.')) : amount;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) bad('amount must be a number > 0');
  const [y, mo, d, h, mi] = m!.slice(1).map(Number);
  const cents = toCents(value);
  if (toWallet === true) {
    if (isDemo()) bad('Disabled in demo mode');
    if (getConfig().currency !== 'EUR') bad('Wallet sync, import and writes support EUR databases only');
    if (str(accountId).startsWith('local:')) bad('local accounts cannot receive Wallet records');
    const acc = db.prepare('SELECT currency FROM accounts WHERE id=?').get(str(accountId)) as { currency: string } | undefined;
    if (!acc) bad('unknown Wallet account');
    if (acc!.currency !== 'EUR') bad('only EUR accounts are supported');
    if (str(categoryId) && !db.prepare('SELECT 1 FROM categories WHERE id=?').get(str(categoryId))) bad('unknown Wallet category');
    const payload = walletPayload({ accountId: str(accountId), categoryId: str(categoryId) || undefined, type, cents, date: str(date), note: str(note) });
    let result: any;
    try {
      result = (await post('/v1/api/records', [payload])).results?.[0];
    } catch (e) {
      return void res.status(502).json({ error: `Wallet rejected the record: ${(e as Error).message}` });
    }
    if (!result?.success || !result.record) {
      return void res.status(502).json({ error: `Wallet rejected the record: ${String(result?.error ?? 'no result').slice(0, 120)}` });
    }
    // ext_id is the Wallet id, so the next sync upserts it unchanged.
    insertApiRecord(result.record);
    db.prepare('UPDATE records SET created_in_app=1 WHERE ext_id=?').run(result.record.id);
    runPipeline();
    return void res.status(201).json(present(db.prepare(`${SELECT} WHERE ext_id=?`).get(result.record.id)));
  }
  const info = db
    .prepare(
      `INSERT INTO records (source, ext_id, account, category, amount_cents, type, payment_type, note, date_utc)
       VALUES ('manual', ?, ?, ?, ?, ?, 'CASH', ?, ?)`,
    )
    .run(
      'manual:' + randomUUID(),
      str(account) || 'Manual',
      str(category),
      type === 'Expenses' ? -cents : cents,
      type,
      str(note),
      athensLocalToUtc(y, mo, d, h, mi, 0),
    );
  runPipeline();
  res.status(201).json(getRecord(info.lastInsertRowid));
}

app.delete('/api/records/:id', async (req, res, next) => {
  try {
    const r = getRecord(req.params.id);
    if (!r) return void res.status(404).json({ error: 'not found' });
    if (req.query.wallet === '1') {
      if (isDemo()) bad('Disabled in demo mode');
      if (r.source !== 'api' || !r.createdInApp) return void res.status(403).json({ error: 'only records created by this app can be deleted in Wallet' });
      const extId = (db.prepare('SELECT ext_id FROM records WHERE id=?').get(r.id) as { ext_id: string }).ext_id;
      let result: any;
      try {
        result = (await del('/v1/api/records', [extId])).results?.[0];
      } catch (e) {
        return void res.status(502).json({ error: `Wallet rejected the delete: ${(e as Error).message}` });
      }
      if (!result?.success) return void res.status(502).json({ error: `Wallet rejected the delete: ${String(result?.error ?? 'no result').slice(0, 120)}` });
    } else if (r.source !== 'manual') return void res.status(403).json({ error: 'only manual records can be deleted' });
    tx(() => {
      db.prepare('DELETE FROM dup_decisions WHERE a=? OR b=?').run(r.id, r.id);
      db.prepare('DELETE FROM core_links WHERE record_id=?').run(r.id);
      db.prepare('DELETE FROM records WHERE id=?').run(r.id);
    });
    runPipeline();
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

app.patch('/api/records/:id', (req, res) => {
  const g = req.body?.groupOverride;
  if (g !== null && !getConfig().wallet.groups.includes(g)) bad('groupOverride must be a known group or null');
  if (!getRecord(req.params.id)) return void res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE records SET group_override=? WHERE id=?').run(g, Number(req.params.id));
  runPipeline();
  res.json(getRecord(req.params.id));
});

app.put('/api/records/:id/core', (req, res) => {
  const r = getRecord(req.params.id);
  if (!r) return void res.status(404).json({ error: 'not found' });
  const key = req.body?.key;
  if (key === null) db.prepare('DELETE FROM core_links WHERE record_id=?').run(r.id);
  else {
    if (!coreKeys().has(key)) bad('key must be a core line or null');
    if (r.type !== 'Expenses') bad('only expenses can be linked');
    if (r.isDup) bad('duplicates cannot be linked');
    if (db.prepare(`SELECT 1 FROM records WHERE id=? AND ${IS_SPLIT}`).get(r.id)) bad('this withdrawal is split, its cash records already count');
    db.prepare('INSERT OR REPLACE INTO core_links (record_id, key) VALUES (?, ?)').run(r.id, key);
  }
  res.json(getRecord(r.id));
});

app.post('/api/keywords', (req, res) => {
  const keyword = str(req.body?.keyword);
  const group = req.body?.group;
  const cfg = getConfig();
  if (!keyword) bad('keyword required');
  if (!cfg.wallet.groups.includes(group)) bad('unknown group');
  const list = cfg.wallet.merchantKeywords;
  if (!list.some((k) => k.keyword.toLowerCase() === keyword.toLowerCase())) {
    list.push({ keyword, group });
    setConfig(cfg);
    runPipeline();
  }
  res.status(201).json(list);
});

app.get('/api/actuals', (req, res) => {
  const m = req.query.month;
  const rows = memo(`actuals:${m === undefined ? '' : str(m)}`, () => (m === undefined
    ? db.prepare('SELECT month, key, cents FROM core_actuals')
    : db.prepare('SELECT month, key, cents FROM core_actuals WHERE month=?')).all(...(m === undefined ? [] : [str(m)]))) as { month: string; key: string; cents: number }[];
  if (m !== undefined) return void res.json(Object.fromEntries(rows.map((r) => [r.key, r.cents])));
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) (out[r.month] ??= {})[r.key] = r.cents;
  res.json(out);
});

app.put('/api/actuals/:month', (req, res) => {
  const month = req.params.month;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) bad('month must be YYYY-MM');
  const keys = getConfig().coreExpenses.map((l) => l.key);
  const body = req.body ?? {};
  for (const [k, v] of Object.entries(body)) {
    if (!keys.includes(k)) bad(`unknown line: ${k}`);
    if (v !== null && !Number.isInteger(v)) bad(`${k} must be integer cents or null`);
  }
  const delOne = db.prepare('DELETE FROM core_actuals WHERE month=? AND key=?');
  const setOne = db.prepare('INSERT OR REPLACE INTO core_actuals (month, key, cents) VALUES (?, ?, ?)');
  tx(() => {
    for (const [k, v] of Object.entries(body)) v === null ? delOne.run(month, k) : setOne.run(month, k, v as number);
  });
  res.status(204).end();
});

// what could be linked to a core line in one month
app.get('/api/core-candidates', (req, res) => {
  const month = monthParam(req.query.month);
  const line = getConfig().coreExpenses.find((l) => l.key === req.query.key) ?? bad('key must be a core line');
  const feeds = new Set(line.source.startsWith('wallet:') ? line.source.slice(7).split('+') : []);
  const suggests = suggestsLine(line.key, line.label);
  const rows = db.prepare(`${SELECT} WHERE month=? AND is_dup=0 AND type='Expenses' AND source IN (?, 'manual') ORDER BY date_utc DESC, id DESC`)
    .all(month, activeSource()).map(present);
  const split = new Set((db.prepare("SELECT record_id AS id FROM cash_splits WHERE decision<>'skip'").all() as { id: number }[]).map((r) => r.id));
  const out: Record<'linked' | 'suggested' | 'others' | 'fed', any[]> = { linked: [], suggested: [], others: [], fed: [] };
  for (const r of rows) {
    if (r.coreKey === line.key) out.linked.push(r);
    else if (r.coreKey || split.has(r.id)) continue;
    else if (feeds.has(r.grp)) out.fed.push(r);
    else if (r.grp === 'Transfer' || r.grp === 'Investing') continue;
    else out[suggests(r.note ?? '') ? 'suggested' : 'others'].push(r);
  }
  const { fed, ...lists } = out;
  res.json(feeds.size ? { ...lists, fed } : lists);
});

app.get('/api/wallet-categories', (req, res) => {
  res.json(db.prepare('SELECT id, name, parent FROM categories ORDER BY parent, name').all());
});

app.get('/api/accounts', (req, res) => {
  res.json(accountRows());
});

// ---- insights

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthParam = (v: unknown): string => (typeof v === 'string' && MONTH.test(v) ? v : bad('month must be YYYY-MM'));
const monthsAgo = (n: number): string => {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString();
};
// non-dup expenses (active source + manual) since `since`
const liveRows = (since: string, extra = ''): any[] =>
  memo(`live:${athensDay()}:${since.slice(0, 10)}:${extra}`, () =>
    (db.prepare(`${SELECT} WHERE is_dup=0 AND type='Expenses' AND source IN (?, 'manual') AND date_utc>=? ${extra}`).all(activeSource(), since) as any[]).map(present));

app.get('/api/cash-topups', (req, res) => {
  // ponytail: 60-day window so old history does not flood the inbox.
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const items = stored(`topups:${athensDay()}:${since.slice(0, 10)}`, () => db.prepare(`${SELECT} WHERE ${UNPAIRED_ATM} AND ${SETTLED} AND date_utc>=? ORDER BY date_utc DESC`).all(since).map(present));
  res.json({ cashAccountId: cashAccount()?.id ?? null, items });
});

// Creates the Cash side of the transfer in Wallet, paired to the existing ATM record.
app.post('/api/cash-topups/:id', async (req, res, next) => {
  try {
    if (isDemo()) bad('Disabled in demo mode');
    const w = db.prepare(`SELECT ext_id AS extId, amount_cents AS cents, date_utc AS dateUtc FROM records WHERE id=? AND ${UNPAIRED_ATM} AND ${SETTLED}`).get(Number(req.params.id)) as
      | { extId: string; cents: number; dateUtc: string }
      | undefined;
    if (!w) return void res.status(404).json({ error: 'not an unpaired ATM withdrawal' });
    const acc = cashAccount();
    if (!acc) bad('No Wallet account named Cash');
    if (acc!.currency !== 'EUR') bad('only EUR accounts are supported');
    const made = await createCashSide(w, acc!.id);
    if ('error' in made) return void res.status(502).json({ error: `Wallet rejected the transfer: ${made.error}` });
    res.status(201).json(present(db.prepare(`${SELECT} WHERE ext_id=?`).get(made.extId)));
  } catch (e) {
    next(e);
  }
});

// Payroll cash pays the cash core lines: split a withdrawal into Cash expenses, once.
const PAYROLL_ATM = `source='api' AND grp='Cash withdrawal' AND type='Expenses' AND is_dup=0 AND account=? AND account<>'Cash' AND ${SETTLED}`;
const decided = (id: number) => !!db.prepare('SELECT 1 FROM cash_splits WHERE record_id=?').get(id);
const openWithdrawal = (id: number) =>
  db.prepare(`SELECT id, ext_id AS extId, amount_cents AS cents, date_utc AS dateUtc FROM records WHERE id=? AND ${PAYROLL_ATM}`)
    .get(id, getConfig().allocation.payrollAccount ?? '') as { id: number; extId: string; cents: number; dateUtc: string } | undefined;
const emergencyAccount = () => {
  const name = getConfig().allocation.goals.emergency.depositTo;
  if (name === 'Cash') return;
  const a = db.prepare('SELECT id, currency FROM accounts WHERE name=?').get(name) as { id: string; currency: string } | undefined;
  return a?.currency === 'EUR' ? { id: a.id, name } : undefined;
};

// a split replaces the withdrawal's own link, so the suggestion must not count it
const linkedWithout = (r: { month: string; grp: string; amountCents: number; coreKey: string | null }): Linked => {
  const linked = linkedByMonth()[r.month] ?? {};
  if (!r.coreKey) return linked;
  const groups = linked[r.coreKey] ?? {};
  return { ...linked, [r.coreKey]: { ...groups, [r.grp]: (groups[r.grp] ?? 0) + r.amountCents } };
};

app.get('/api/cash-splits', (req, res) => {
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  res.json(stored(`splits:${athensDay()}:${since.slice(0, 10)}`, () => cashSplits(since)));
});

const cashSplits = (since: string) => {
  const cfg = getConfig();
  const unpaired = new Set((db.prepare(`SELECT id FROM records WHERE ${UNPAIRED_ATM}`).all() as { id: number }[]).map((r) => r.id));
  const items = (db.prepare(`${SELECT} WHERE ${PAYROLL_ATM} AND date_utc>=? AND id NOT IN (SELECT record_id FROM cash_splits) ORDER BY date_utc DESC`)
    .all(cfg.allocation.payrollAccount ?? '', since) as any[])
    .map((r) => ({ ...present(r), paired: !unpaired.has(r.id), parts: suggestSplit(cfg, monthGroupSpend(r.month), monthTyped(r.month), -r.amountCents, linkedWithout(present(r))) }));
  return { cashAccountId: cashAccount()?.id ?? null, emergency: emergencyAccount()?.name ?? null, items };
};

app.post('/api/cash-splits/:id/skip', (req, res) => {
  if (isDemo()) bad('Disabled in demo mode');
  const w = openWithdrawal(Number(req.params.id));
  if (!w) return void res.status(404).json({ error: 'not a payroll cash withdrawal' });
  db.prepare("INSERT OR IGNORE INTO cash_splits (record_id, decision) VALUES (?, 'skip')").run(w.id);
  res.status(204).end();
});

app.post('/api/cash-splits/:id', async (req, res, next) => {
  try {
    if (isDemo()) bad('Disabled in demo mode');
    const cfg = getConfig();
    if (cfg.currency !== 'EUR') bad('Wallet sync, import and writes support EUR databases only');
    const parts: unknown = req.body?.parts;
    const emergencyCents: unknown = req.body?.emergencyCents ?? 0;
    const lines = new Map(cashLines(cfg).map((l) => [l.key, l]));
    if (!Array.isArray(parts)) bad('parts must be an array');
    const seen = new Set<string>();
    for (const p of parts as any[]) {
      if (!lines.has(p?.key) || seen.has(p.key)) bad('parts must name distinct cash lines');
      if (!Number.isSafeInteger(p.cents) || p.cents <= 0) bad('cents must be a positive integer');
      seen.add(p.key);
    }
    if (!Number.isSafeInteger(emergencyCents) || (emergencyCents as number) < 0) bad('emergencyCents must be a non-negative integer');
    const rest = emergencyCents as number;
    if (!seen.size && !rest) bad('nothing to split');

    const w = openWithdrawal(Number(req.params.id));
    if (!w) return void res.status(404).json({ error: 'not a payroll cash withdrawal' });
    if (decided(w.id)) return void res.status(409).json({ error: 'this withdrawal is already decided' });
    if ((parts as { cents: number }[]).reduce((s, p) => s + p.cents, rest) > -w.cents) bad('parts exceed the withdrawal');
    const cash = cashAccount();
    if (!cash) bad('No Wallet account named Cash');
    if (cash!.currency !== 'EUR') bad('only EUR accounts are supported');
    if (db.prepare(`SELECT 1 FROM records WHERE id=? AND ${UNPAIRED_ATM}`).get(w.id)) return void res.status(409).json({ error: 'Add to Cash first' });
    const target = rest ? emergencyAccount() : undefined;
    if (rest && !target) bad('the emergency deposit account must be a EUR Wallet account other than Cash');

    const categories = db.prepare('SELECT id, name FROM categories').all() as { id: string; name: string }[];
    const categoryFor = (group: string) =>
      cfg.wallet.categoryMap.filter((m) => m.group === group)
        .map((m) => categories.find((c) => (CATEGORY_ALIAS[c.name] ?? c.name) === m.walletCategory)?.id)
        .find(Boolean);
    const item = (label: string, group: string, cents: number, extra: object) => ({
      label,
      group,
      payload: { accountId: cash!.id, amount: { value: -cents / 100, currencyCode: 'EUR' }, recordDate: w.dateUtc, note: label.slice(0, 255), ...extra },
    });
    const items = (parts as { key: string; cents: number }[]).map((p) => {
      const line = lines.get(p.key)!;
      const group = line.source.slice('wallet:'.length).split('+')[0]!;
      const categoryId = categoryFor(group);
      return item(line.label, group, p.cents, categoryId ? { categoryId } : {});
    });
    if (target) items.push(item(target.name, 'Transfer', rest, { transfer: { pairingMode: 'new', accountId: target.id } }));

    // Claimed before the first await: a second submit, or a retry after a half-written post, cannot create records twice.
    db.prepare("INSERT INTO cash_splits (record_id, decision) VALUES (?, 'split')").run(w.id);
    const release = () => db.prepare('DELETE FROM cash_splits WHERE record_id=?').run(w.id);
    let results: any[];
    try {
      results = (await post('/v1/api/records', items.map((i) => i.payload))).results ?? [];
    } catch (e) {
      const msg = (e as Error).message;
      // a 4xx, rate limit or missing token means nothing was written; anything else might have been
      if (/failed: (4\d\d|rate limited)|WALLET_API_TOKEN/.test(msg)) {
        release();
        return void res.status(502).json({ error: `Wallet rejected the split: ${msg}` });
      }
      return void res.status(502).json({ error: `No clear answer from Wallet (${msg}). Check the Cash account in Wallet before adding anything again` });
    }
    const resultAt = (i: number) => results.find((r, n) => (r.inputIndex ?? n) === i);
    const problems: string[] = [];
    items.forEach(({ label, group, payload }, i) => {
      const r = resultAt(i);
      if (!r?.success) return void problems.push(`${label} not created (${String(r?.error ?? 'no result').slice(0, 120)})`);
      if ('transfer' in payload && !r.createdMirrorRecordId) problems.push(`${label}: receiving side not created`);
      if (!r.record) return;
      insertApiRecord(r.record);
      db.prepare('UPDATE records SET created_in_app=1, group_override=? WHERE ext_id=?').run(group, r.record.id);
    });
    if (items.every((_, i) => resultAt(i)?.success === false)) release();
    runPipeline();
    if (problems.length) return void res.status(502).json({ error: `Wallet: ${problems.join('; ')}. Fix the rest in Wallet` });
    res.status(201).json({ created: items.length });
  } catch (e) {
    next(e);
  }
});

app.get('/api/possible-duplicates', (req, res) => {
  const since = monthsAgo(13);
  res.json(stored(`possibleDups:${athensDay()}:${since.slice(0, 10)}`, () => {
    const rows = liveRows(since);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const decided = memo('dupDecisions', () => new Set((db.prepare('SELECT a, b FROM dup_decisions').all() as { a: number; b: number }[]).map((d) => pairKey(d.a, d.b))));
    // hidden on amount and date alone: the user confirms or undoes it
    const hidden = (db.prepare(`${SELECT} WHERE is_dup=1 AND type='Expenses' AND source IN (?, 'manual') AND date_utc>=?`).all(activeSource(), since) as any[])
      .map(present)
      .flatMap((a) => {
        const b = byId.get(a.dupOf);
        return b && !decided.has(pairKey(a.id, b.id)) && doubtful(a.note, b.note) ? [{ a, b, hidden: true }] : [];
      });
    return [...possibleDuplicates(rows.map(toRec), decided).map((p) => ({ a: byId.get(p.a.id), b: byId.get(p.b.id) })), ...hidden];
  }));
});

app.post('/api/possible-duplicates', (req, res) => {
  const { a, b, decision } = req.body ?? {};
  if (!Number.isInteger(a) || !Number.isInteger(b) || a === b) bad('a and b must be two different record ids');
  if (decision !== 'dup' && decision !== 'not') bad("decision must be 'dup' or 'not'");
  if (!getRecord(a) || !getRecord(b)) return void res.status(404).json({ error: 'not found' });
  db.prepare('INSERT OR REPLACE INTO dup_decisions (a, b, decision) VALUES (?, ?, ?)').run(Math.min(a, b), Math.max(a, b), decision);
  runPipeline();
  res.status(204).end();
});

const unclassified = (): (AskRow & Record<string, unknown>)[] => {
  const since = monthsAgo(24);
  return stored(`unclassified:${athensDay()}:${since.slice(0, 10)}`, () => {
    const rows = liveRows(since);
    const classified = rows.filter((r) => r.grp !== 'Other').map((r) => ({ note: r.note, group: r.grp }));
    // answered on the phone record that this bank record replaced
    const answered = new Set(db.prepare('SELECT dup_of AS id FROM records WHERE is_dup=1 AND group_override IS NOT NULL').all().map((r: any) => r.id));
    const mixed = new Set(unsure(rows.map((r) => ({ ...toRec(r), grp: r.grp })), getConfig(), monthsAgo(2)));
    return rows.flatMap((r) =>
      r.grp === 'Other' ? [{ ...r, suggestion: suggestGroup(toRec(r), classified) }]
      // accepting the current group stores it as the answer
      : mixed.has(r.id) && !r.coreKey && !answered.has(r.id) ? [{ ...r, suggestion: { group: r.grp, confidence: 0 } }] : []);
  });
};

app.get('/api/unclassified', (req, res) => {
  res.json(unclassified());
});

/** What the phone may ask about. */
export const questionFacts = (): Question[] =>
  stored(`questions:${athensDay()}`, () => questions(unclassified(), liveRows(monthsAgo(6)), athensDay(), getConfig().currency ?? 'EUR'));

app.post('/api/records/bulk-group', (req, res) => {
  const { ids, group, at } = req.body ?? {};
  if (!Array.isArray(ids) || !ids.length || !ids.every(Number.isInteger)) bad('ids must be a non-empty array of record ids');
  if (!getConfig().wallet.groups.includes(group)) bad('unknown group');
  // from a notification: the record may be gone since, and its id taken by another payment
  if (at !== undefined && !ids.every((id: number) => getRecord(id)?.dateUtc === at)) return void res.status(404).json({ error: 'this payment has changed' });
  const upd = db.prepare('UPDATE records SET group_override=? WHERE id=?');
  tx(() => {
    for (const id of ids) upd.run(group, id);
  });
  runPipeline();
  res.status(204).end();
});

app.get('/api/balances/history', (req, res) => {
  const hidden = getConfig().allocation.hiddenAccounts;
  const rows = db.prepare('SELECT day, account, balance_cents AS balanceCents FROM balance_snapshots ORDER BY day, account').all() as { day: string; account: string; balanceCents: number }[];
  res.json(rows.filter((r) => !hidden.includes(r.account)).map((r) => (r.account === 'Cash' ? { ...r, balanceCents: pocketCents(r.day) ?? r.balanceCents } : r)));
});

app.get('/api/month-close/:month', (req, res) => {
  res.json(monthCloseOutlook(monthParam(req.params.month)));
});

app.put('/api/month-close/:month', (req, res) => {
  const month = monthParam(req.params.month);
  const done = req.body?.done;
  if (!Array.isArray(done) || !done.every((d) => typeof d === 'string')) bad('done must be an array of strings');
  db.prepare('INSERT OR REPLACE INTO month_close (month, json) VALUES (?, ?)').run(month, JSON.stringify(done));
  res.status(204).end();
});

app.get('/api/payday', (req, res) => {
  res.json(paydayOutlook());
});

// ---- cash pocket

const cashState = () => {
  const hasAccount = !getConfig().allocation.hiddenAccounts.includes('Cash');
  const account = hasAccount
    ? (db.prepare("SELECT balance_cents AS cents FROM accounts WHERE name='Cash'").get() as { cents: number | null } | undefined)
    : undefined;
  if (!account) return { hasAccount: false, walletCents: null, count: null, pocketCents: null, records: [] };
  const since = Date.now() - 60 * 86_400_000;
  const inWindow = (r: { dateUtc: string }) => Date.parse(r.dateUtc) >= since;
  const kept = stored('cashRecords', () => db.prepare(`${SELECT} WHERE account='Cash' AND source IN (?, 'manual') AND date_utc>=? ORDER BY date_utc DESC, id DESC`)
    .all(activeSource(), new Date(since).toISOString()).map(present).filter((r) => isPocket(r) && inWindow(r)));
  // the window only moves forward, so filtering a kept list again is exact
  return { hasAccount: true, walletCents: account.cents, count: cashCount(), pocketCents: pocketCents(), records: kept.filter(inWindow) };
};

app.get('/api/cash', (req, res) => {
  res.json(cashState());
});

app.put('/api/cash/count', (req, res) => {
  const cents = req.body?.cents;
  if (!Number.isSafeInteger(cents) || cents < 0) bad('cents must be a whole number, 0 or more');
  const before = cashState();
  if (!before.hasAccount) bad('no Cash account');
  db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('cash_count', ?)").run(JSON.stringify({ cents, at: new Date().toISOString() }));
  res.json({ gapCents: before.pocketCents === null ? null : before.pocketCents - cents, ...cashState() });
});

app.get('/api/year/:y', (req, res) => {
  if (!/^\d{4}$/.test(req.params.y)) bad('year must be YYYY');
  const year = Number(req.params.y);
  const w = getConfig().wallet;
  const review = yearReview(spendSummary(), year, ['Income', ...w.excludedGroups]);
  if (req.query.format !== 'csv') return void res.json(review);
  const eur = (c: number) => (c / 100).toFixed(2);
  const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const lines = ['group,amount,prev,delta', ...review.groups.map((g) => [cell(g.group), eur(g.cents), eur(g.prevCents), eur(g.deltaCents)].join(','))];
  res.type('text/csv').attachment(`year-${year}.csv`).send(lines.join('\n') + '\n');
});

app.get('/api/year/:y/highlights', (req, res) => {
  if (!/^\d{4}$/.test(req.params.y)) bad('year must be YYYY');
  res.json(highlightsOutlook(Number(req.params.y)));
});

app.get('/api/challenge', (req, res) => {
  res.json(challengeOutlook());
});

app.get('/api/owed', (req, res) => {
  res.json(owedOutlook());
});

app.get('/api/recurring', (req, res) => {
  res.json({ ...monthly(), yearly: yearlyOutlook() });
});

app.get('/api/forecast', (req, res) => {
  res.json(forecastOutlook());
});

app.get('/api/notices', (req, res) => {
  res.json(noticesOutlook());
});

app.post('/api/notices/dismiss', (req, res) => {
  const key = req.body?.key;
  if (typeof key !== 'string' || !key || key.length > 300) bad('key must be 1 to 300 characters');
  dismissNotice(key);
  res.status(204).end();
});

app.get('/api/suggest', (req, res) => {
  res.json(suggest(str(req.query.note)));
});

const dayParam = (v: unknown): string => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad('day must be YYYY-MM-DD'));
const habitParam = (v: unknown): string => (getConfig().habits?.some((h) => h.id === v) ? (v as string) : bad('unknown habit'));

app.get('/api/habits', (req, res) => {
  const from = dayParam(req.query.from);
  const to = dayParam(req.query.to);
  res.json(db.prepare('SELECT day, habit FROM habit_log WHERE day BETWEEN ? AND ? ORDER BY day, habit').all(from, to));
});

app.put('/api/habits/:day/:habit', (req, res) => {
  db.prepare('INSERT OR IGNORE INTO habit_log (day, habit) VALUES (?, ?)').run(dayParam(req.params.day), habitParam(req.params.habit));
  res.status(204).end();
});

app.delete('/api/habits/:day/:habit', (req, res) => {
  db.prepare('DELETE FROM habit_log WHERE day=? AND habit=?').run(dayParam(req.params.day), req.params.habit);
  res.status(204).end();
});

app.get('/api/push/key', (req, res) => {
  res.json({ key: runtimeEnv().VAPID_PUBLIC_KEY || null });
});

// Never log subscriptions: the endpoint is a bearer URL for pushing to this device.
app.post('/api/push/subscribe', (req, res) => {
  if (isDemo()) bad('Disabled in demo mode');
  const { endpoint, keys } = req.body ?? {};
  let https = false;
  try {
    https = typeof endpoint === 'string' && new URL(endpoint).protocol === 'https:';
  } catch {}
  if (!https || typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string' || !keys.p256dh || !keys.auth) bad('invalid push subscription');
  db.prepare('INSERT OR REPLACE INTO push_subscriptions (endpoint, json) VALUES (?, ?)').run(endpoint, JSON.stringify({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }));
  res.status(204).end();
});

app.delete('/api/push/subscribe', (req, res) => {
  if (isDemo()) bad('Disabled in demo mode');
  const endpoint = req.body?.endpoint;
  if (typeof endpoint !== 'string' || !endpoint) bad('endpoint required');
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint=?').run(endpoint);
  res.status(204).end();
});

const syncController = () => currentRuntime()?.sync ?? localSyncController;

app.post('/api/sync', async (req, res, next) => {
  try {
    if (isDemo()) bad('Disabled in demo mode');
    if (getConfig().currency !== 'EUR') bad('Wallet sync, import and writes support EUR databases only');
    res.status(202).json(await syncController().start());
  } catch (error) {
    next(error);
  }
});

app.get('/api/sync', (req, res) => res.json(syncController().status()));

app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof BadRequest || (err as any).type === 'entity.parse.failed') return void res.status(400).json({ error: err.message });
  console.error(err.message);
  res.status(500).json({ error: 'internal error' });
});

const port = Number(runtimeEnv().PORT ?? 3000);
if (import.meta.main) {
  app.listen(port, '127.0.0.1', () => {
    console.log(`listening on http://127.0.0.1:${port}`);
  });
  startScheduler();
}
