import { db, getConfig, tx } from './db.ts';
import { memo, stored } from './memo.ts';
import { owedStatus } from '../../shared/src/owed.ts';
import { dedupe, pairKey } from '../../shared/src/dedupe.ts';
import { classify } from '../../shared/src/classify.ts';
import { learnGroups } from '../../shared/src/learn.ts';
import { recordMonth } from '../../shared/src/month.ts';
import { summarize, type Summary } from '../../shared/src/summary.ts';
import type { Rec } from '../../shared/src/types.ts';

export const toRec = (r: Record<string, any>): Rec => ({
  id: r.id, source: r.source, account: r.account, category: r.category, parentCategory: r.parentCategory ?? undefined, amountCents: r.amountCents,
  type: r.type, paymentType: r.paymentType, note: r.note, dateUtc: r.dateUtc, groupOverride: r.groupOverride,
  pairedTransfer: !!r.pairedTransfer,
});

export const activeSource = (): 'api' | 'import' => memo('activeSource', () => (db.prepare("SELECT 1 FROM records WHERE source='api' LIMIT 1").get() ? 'api' : 'import'));

export type BaseRow = {
  id: number; account: string; category: string; note: string; type: string; grp: string; amountCents: number; paymentType: string; dateUtc: string; month: string; isDup: number; createdInApp?: number;
};

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Records of the active source and manual ones, light columns only: one read that most aggregates derive from. */
// NOT INDEXED: a scan through an index counts two rows per record. Sorted here, as ORDER BY is metered too; the order is the one that index gave.
export const baseRows = (): BaseRow[] => memo('baseRows', () => (db.prepare(`SELECT id, source, account, category, note, type, grp,
  amount_cents AS amountCents, payment_type AS paymentType, date_utc AS dateUtc, month, is_dup AS isDup, created_in_app AS createdInApp FROM records NOT INDEXED
  WHERE source IN (?, 'manual')`).all(activeSource()) as (BaseRow & { source: string })[])
  .sort((a, b) => compare(a.source, b.source) || compare(a.dateUtc, b.dateUtc)));

/** SQLite's text order: NULL first, then by bytes. */
export const sqlOrder = (a: string | null, b: string | null): number =>
  a === b ? 0 : a === null ? -1 : b === null ? 1 : Buffer.compare(Buffer.from(a), Buffer.from(b));

export function runPipeline(): void {
  const cfg = getConfig();
  const active = activeSource();
  const inactive = active === 'api' ? 'import' : 'api';
  const rows = db
      .prepare(
        `SELECT id, source, account, category, amount_cents AS amountCents, type, payment_type AS paymentType, note, date_utc AS dateUtc,
           group_override AS groupOverride, json_extract(raw_json, '$.category.group.name') AS parentCategory,
           json_extract(raw_json, '$.transfer.type') = 'paired' AS pairedTransfer,
           ext_id AS extId, created_in_app AS createdInApp, json_extract(raw_json, '$.transfer.mirrorRecord.id') AS mirrorId,
           is_dup AS isDup, dup_of AS dupOf, grp, month FROM records`,
      )
      .all() as Record<string, any>[];
  const recs = rows.map(toRec);
  // the receiving side of a transfer this app created is never income, whatever Wallet categorizes it as
  const sent = new Set(rows.filter((r) => r.createdInApp && r.groupOverride === 'Transfer').map((r) => r.extId));
  const mirrors = new Set(rows.filter((r) => sent.has(r.mirrorId)).map((r) => r.id));
  const byId = new Map(recs.map((r) => [r.id, r]));
  const decisions = db.prepare('SELECT a, b, decision FROM dup_decisions').all() as { a: number; b: number; decision: 'dup' | 'not' }[];
  // confirmed duplicate pairs: keep the bank-synced record, else the later one
  const confirmed = new Map<number, number>();
  // records a confirmed pair uses up: the automatic matching must not pair them a second time
  const taken = new Set<number>();
  for (const { a, b, decision } of decisions) {
    const [x, y] = [byId.get(a), byId.get(b)];
    // the inactive source must not pair with the active one
    if (decision !== 'dup' || !x || !y || x.source === inactive || y.source === inactive || confirmed.has(a) || confirmed.has(b)) continue;
    const keepY = x.paymentType === y.paymentType ? y.dateUtc >= x.dateUtc : y.paymentType === 'TRANSFER';
    const [hidden, kept] = keepY ? [x, y] : [y, x];
    confirmed.set(hidden.id, kept.id);
    taken.add(hidden.id);
    // a bank record confirmed against a non-phone record can still absorb its phone record
    if (kept.paymentType !== 'TRANSFER' || hidden.paymentType === 'MOBILE_PAYMENT') taken.add(kept.id);
  }
  const notSame = new Set(decisions.filter((d) => d.decision === 'not').map((d) => pairKey(d.a, d.b)));
  // taking cash out is never the payment made with it
  const groupOf = (id: number) => classify(byId.get(id)!, cfg);
  const cashSpent = (mobile: number, transfer: number) => groupOf(transfer) === 'Cash withdrawal' && !cfg.wallet.excludedGroups.includes(groupOf(mobile));
  const dups = new Map([...dedupe(recs.filter((r) => r.source !== inactive && !taken.has(r.id)), notSame, cashSpent), ...confirmed]);
  // a group picked on a phone record stays when the bank's record takes its place
  for (const [dup, kept] of dups) byId.get(kept)!.groupOverride ??= byId.get(dup)!.groupOverride;
  const learned = learnGroups(recs.filter((r) => r.source !== inactive && !dups.has(r.id)), cfg);
  // paid-back money is neither income nor spending
  const settled = new Set(owedStatus(cfg.owed ?? [], recs.filter((r) => r.source !== inactive && !dups.has(r.id)))
    .flatMap((d) => (d.debt.income ? [] : d.payments.map((p) => p.id))));
  const upd = db.prepare('UPDATE records SET is_dup=?, dup_of=?, grp=?, month=? WHERE id=?');
  tx(() => {
    recs.forEach((r, i) => {
      const was = rows[i];
      const [isDup, dupOf] = [dups.has(r.id) ? 1 : 0, dups.get(r.id) ?? null];
      const grp = !r.groupOverride && (mirrors.has(r.id) || settled.has(r.id)) ? 'Transfer' : (learned.get(r.id) ?? classify(r, cfg));
      const month = recordMonth(r, cfg);
      if (was.isDup !== isDup || was.dupOf !== dupOf || was.grp !== grp || was.month !== month) upd.run(isDup, dupOf, grp, month, r.id);
    });
    // a phone payment turns into a duplicate once the bank record arrives: its core link moves to the record that stays
    db.prepare('INSERT OR IGNORE INTO core_links (record_id, key) SELECT dup_of, key FROM core_links JOIN records ON id=record_id WHERE is_dup=1 AND dup_of IS NOT NULL').run();
    db.prepare('DELETE FROM core_links WHERE record_id IN (SELECT id FROM records WHERE is_dup=1)').run();
  });
}

export const spendSummary = (): Summary => stored('spendSummary', () => {
  const inc = getConfig().wallet.incomeGroups;
  // as SQL reads `grp NOT IN (...)`: unknown for NULL, unless the list is empty
  const notIncome = (grp: string | null) => !inc.length || (grp !== null && !inc.includes(grp));
  return summarize(baseRows().filter((r) => r.isDup === 0 && (r.type === 'Expenses' || notIncome(r.grp))));
});

/** Income that arrived per month: only income groups, so no transfers, top-ups or paybacks. */
export const incomeByMonth = (): Record<string, number> => stored('incomeByMonth', () => {
  const inc = getConfig().wallet.incomeGroups;
  const sums = new Map<string, number>();
  for (const r of baseRows()) {
    if (r.isDup === 0 && r.type === 'Income' && inc.includes(r.grp)) sums.set(r.month, (sums.get(r.month) ?? 0) + r.amountCents);
  }
  return Object.fromEntries([...sums].sort((a, b) => sqlOrder(a[0], b[0])));
});

/** Single purchases of at least `allocation.oneOffFrom`, by month and group: a new TV says nothing about a usual month. Linked core costs are not in here. */
export const bigBuys = (): Record<string, Record<string, number>> => stored('bigBuys', () => {
  const from = getConfig().allocation.oneOffFrom;
  if (!from) return {};
  const linked = new Set((db.prepare('SELECT record_id AS id FROM core_links').all() as { id: number }[]).map((r) => r.id));
  const rows = baseRows()
    .filter((r) => r.isDup === 0 && r.type === 'Expenses' && r.amountCents <= -from && !linked.has(r.id))
    .sort((a, b) => sqlOrder(a.month, b.month) || sqlOrder(a.grp, b.grp));
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    const month = (out[r.month] ??= {});
    month[r.grp] = (month[r.grp] ?? 0) - r.amountCents;
  }
  return out;
});
