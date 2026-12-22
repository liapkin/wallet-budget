import { db, getConfig, tx } from './db.ts';
import { memo } from './memo.ts';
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

export const spendSummary = (): Summary => memo('spendSummary', spendSummaryQuery);

function spendSummaryQuery(): Summary {
  const inc = getConfig().wallet.incomeGroups;
  const rows = db
    .prepare(
      `SELECT month, grp, amount_cents AS amountCents FROM records WHERE is_dup=0 AND source IN (?, 'manual') AND (type='Expenses' OR grp NOT IN (${inc.map(() => '?').join(',')}))`,
    )
    .all(activeSource(), ...inc) as { month: string; grp: string; amountCents: number }[];
  return summarize(rows);
}

/** Income that arrived per month: only income groups, so no transfers, top-ups or paybacks. */
export const incomeByMonth = (): Record<string, number> => memo('incomeByMonth', () => {
  const inc = getConfig().wallet.incomeGroups;
  const rows = db
    .prepare(`SELECT month, SUM(amount_cents) AS c FROM records WHERE is_dup=0 AND type='Income' AND grp IN (${inc.map(() => '?').join(',')}) AND source IN (?, 'manual') GROUP BY month`)
    .all(...inc, activeSource()) as { month: string; c: number }[];
  return Object.fromEntries(rows.map((r) => [r.month, r.c]));
});

/** Single purchases of at least 100, by month and group: a new TV says nothing about a usual month. Linked core costs are not in here. */
export const bigBuys = (): Record<string, Record<string, number>> => memo('bigBuys', () => {
  const rows = db
    .prepare(`SELECT month, grp, -SUM(amount_cents) AS c FROM records WHERE is_dup=0 AND type='Expenses' AND amount_cents<=-10000
      AND source IN (?, 'manual') AND id NOT IN (SELECT record_id FROM core_links) GROUP BY month, grp`)
    .all(activeSource()) as { month: string; grp: string; c: number }[];
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) (out[r.month] ??= {})[r.grp] = r.c;
  return out;
});
