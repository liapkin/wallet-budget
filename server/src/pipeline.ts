import { db, getConfig, tx } from './db.ts';
import { memo, stored } from './memo.ts';
import { dedupe } from '../../shared/src/dedupe.ts';
import { classify } from '../../shared/src/classify.ts';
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
  id: number; account: string; category: string; note: string; type: string; grp: string; amountCents: number; paymentType: string; dateUtc: string; month: string; isDup: number;
};

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Records of the active source and manual ones, light columns only: one read that most aggregates derive from. */
// NOT INDEXED: a scan through an index counts two rows per record. Sorted here, as ORDER BY is metered too; the order is the one that index gave.
export const baseRows = (): BaseRow[] => memo('baseRows', () => (db.prepare(`SELECT id, source, account, category, note, type, grp,
  amount_cents AS amountCents, payment_type AS paymentType, date_utc AS dateUtc, month, is_dup AS isDup FROM records NOT INDEXED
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
           ext_id AS extId, created_in_app AS createdInApp, json_extract(raw_json, '$.transfer.mirrorRecord.id') AS mirrorId FROM records`,
      )
      .all() as Record<string, any>[];
  const recs = rows.map(toRec);
  // the receiving side of a transfer this app created is never income, whatever Wallet categorizes it as
  const sent = new Set(rows.filter((r) => r.createdInApp && r.groupOverride === 'Transfer').map((r) => r.extId));
  const mirrors = new Set(rows.filter((r) => sent.has(r.mirrorId)).map((r) => r.id));
  // the inactive source must not pair with the active one
  const dups = dedupe(recs.filter((r) => r.source !== inactive));
  // confirmed duplicate pairs: keep the bank-synced record, else the later one
  const byId = new Map(recs.map((r) => [r.id, r]));
  for (const { a, b } of db.prepare("SELECT a, b FROM dup_decisions WHERE decision='dup'").all() as { a: number; b: number }[]) {
    const [x, y] = [byId.get(a), byId.get(b)];
    if (!x || !y || x.source === inactive || y.source === inactive || dups.has(a) || dups.has(b)) continue;
    const keepY = x.paymentType === y.paymentType ? y.dateUtc >= x.dateUtc : y.paymentType === 'TRANSFER';
    dups.set(keepY ? a : b, keepY ? b : a);
  }
  const upd = db.prepare(`UPDATE records SET is_dup=?, dup_of=?, grp=?, month=? WHERE id=?
    AND (is_dup IS NOT ? OR dup_of IS NOT ? OR grp IS NOT ? OR month IS NOT ?)`);
  tx(() => {
    for (const r of recs) {
      const derived = [dups.has(r.id) ? 1 : 0, dups.get(r.id) ?? null, !r.groupOverride && mirrors.has(r.id) ? 'Transfer' : classify(r, cfg), recordMonth(r, cfg)] as const;
      upd.run(...derived, r.id, ...derived);
    }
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

/** Single purchases of at least 100, by month and group: a new TV says nothing about a usual month. Linked core costs are not in here. */
export const bigBuys = (): Record<string, Record<string, number>> => stored('bigBuys', () => {
  const linked = new Set((db.prepare('SELECT record_id AS id FROM core_links').all() as { id: number }[]).map((r) => r.id));
  const rows = baseRows()
    .filter((r) => r.isDup === 0 && r.type === 'Expenses' && r.amountCents <= -10000 && !linked.has(r.id))
    .sort((a, b) => sqlOrder(a.month, b.month) || sqlOrder(a.grp, b.grp));
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    const month = (out[r.month] ??= {});
    month[r.grp] = (month[r.grp] ?? 0) - r.amountCents;
  }
  return out;
});
