// What lies ahead and what is worth saying: queries and assembly for the routes and the hosted worker.
// Never selects payee.
import { db, getConfig } from './db.ts';
import { memo, stored } from './memo.ts';
import { activeSource, baseRows, bigBuys, incomeByMonth, spendSummary, type BaseRow } from './pipeline.ts';
import { isSpend, projectMonthEnd, trendToDay } from '../../shared/src/analysis.ts';
import { capsFor, closeLimits, monthStatus, monthVerdict, plannedGroups, walletGroups, type CloseLimit, type Linked } from '../../shared/src/budget.ts';
import { pocket, type CashCount } from '../../shared/src/cash.ts';
import { classify } from '../../shared/src/classify.ts';
import { forecast, paydays, usualMonthly, type Forecast } from '../../shared/src/forecast.ts';
import { merchantOf, monthClose, suggestGroup, type Transfer } from '../../shared/src/insights.ts';
import { athensDay } from '../../shared/src/month.ts';
import { paydayPlan, type PaydayPlan } from '../../shared/src/payday.ts';
import { notices, type Notice } from '../../shared/src/notices.ts';
import { daysBetween, endedKey, recurringBills, recurringTotal, type RecurringItem } from '../../shared/src/recurring.ts';
import { challengeStatus, type ChallengeStatus } from '../../shared/src/challenge.ts';
import { yearHighlights, type YearHighlights } from '../../shared/src/highlights.ts';
import { owedStatus, type OwedRow, type OwedStatus } from '../../shared/src/owed.ts';
import type { Rec } from '../../shared/src/types.ts';
import type { weeklyText } from '../../shared/src/weekly.ts';
import { soundsLike } from '../../shared/src/sounds.ts';
import { clampedDay, nextYearly, suggestYearly, yearlySetAside } from '../../shared/src/yearly.ts';

export type WeeklyFacts = Parameters<typeof weeklyText>[0];

/** 'YYYY-MM', `back` months before the month of `today`. */
const monthBack = (today: string, back: number): string => clampedDay(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - back, 1).slice(0, 7);

const daily = <T>(key: string, compute: (today: string) => T, cache = stored<T>): T => {
  const today = athensDay();
  return cache(`outlook:${key}:${today}`, () => compute(today));
};

// non-dup records of the last `months` months, the current one included
const records = (months: number): BaseRow[] =>
  daily(`records:${months}`, (today) => {
    const from = monthBack(today, months - 1);
    return baseRows().filter((r) => r.isDup === 0 && r.month !== null && r.month >= from);
  }, memo);

const spendRows = (months: number): BaseRow[] => {
  const cfg = getConfig();
  return records(months).filter((r) => isSpend({ ...r, isDup: false }, cfg));
};

/** Keys of the core lines in config; a link to any other key counts for nothing. */
export const coreKeys = (): Set<string> => memo('coreKeys', () => new Set(getConfig().coreExpenses.map((l) => l.key)));

// a split withdrawal is already counted through the records the split created, so its own link is void
export const IS_SPLIT = "EXISTS (SELECT 1 FROM cash_splits WHERE cash_splits.record_id=records.id AND decision<>'skip')";

export const linkedByMonth = (): Record<string, Linked> =>
  stored('linked', () => {
    // CROSS JOIN keeps the few links as the outer loop; otherwise every record is read
    const rows = db.prepare(`SELECT core_links.key AS key, month, grp, amount_cents AS cents FROM core_links CROSS JOIN records ON records.id=core_links.record_id
      WHERE is_dup=0 AND type='Expenses' AND source IN (?, 'manual') AND NOT ${IS_SPLIT} ORDER BY source, date_utc, records.id`).all(activeSource()) as { key: string; month: string; grp: string; cents: number }[];
    const out: Record<string, Linked> = {};
    for (const r of rows) {
      if (!coreKeys().has(r.key)) continue;
      const groups = ((out[r.month] ??= {})[r.key] ??= {});
      groups[r.grp] = (groups[r.grp] ?? 0) - r.cents;
    }
    return out;
  });

/** Expenses the user would recognise for a line: same merchant as linked before, or a word of its label in the note. */
export function suggestsLine(key: string, label: string): (note: string) => boolean {
  const merchants = new Set((db.prepare('SELECT note FROM core_links CROSS JOIN records ON records.id=core_links.record_id WHERE core_links.key=? AND month>=?')
    .all(key, monthBack(athensDay(), 12)) as { note: string | null }[]).map((r) => merchantOf(r.note ?? '')));
  merchants.delete('');
  const words = plain(label).match(/\p{L}{4,}/gu) ?? [];
  return (note) => merchants.has(merchantOf(note)) || words.some((w) => plain(note).includes(w));
}

const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

const dismissedKeys = (): Set<string> => new Set((db.prepare('SELECT key FROM notice_dismissed').all() as { key: string }[]).map((r) => r.key));

/** Bills not marked as ended. A later payment changes `lastDay`, so it brings the bill back. */
const activeBills = (rows: BaseRow[], today: string) => {
  const ended = dismissedKeys();
  const groups = getConfig().coreExpenses.flatMap((l) => walletGroups(l.source) ?? []);
  return recurringBills(rows, today, groups).filter(({ item }) => !ended.has(endedKey(item)));
};

export const monthly = (): { items: RecurringItem[]; totalCents: number } =>
  daily('monthly', (today) => {
    const items = activeBills(spendRows(13), today).map((b) => b.item);
    return { items, totalCents: recurringTotal(items) };
  });

export const challengeOutlook = (): (ChallengeStatus & { group: string; since: string }) | null =>
  daily('challenge', (today) => {
    const { challenge } = getConfig();
    if (!challenge) return null;
    const payments = baseRows()
      .filter((r) => r.isDup === 0 && r.type === 'Expenses' && r.grp === challenge.group)
      .map((r) => ({ day: athensDay(r.dateUtc), cents: -r.amountCents }));
    return { ...challenge, ...challengeStatus(payments, challenge.since, today) };
  });

export const owedOutlook = (): OwedStatus[] =>
  stored('owed', () => owedStatus(getConfig().owed ?? [], baseRows().filter((r) => r.isDup === 0) as OwedRow[]));

export const yearlyOutlook = () =>
  daily('yearly', (today) => {
    const cfg = getConfig();
    const bills = nextYearly(cfg.yearlyBills ?? [], today);
    return {
      bills,
      suggestions: suggestYearly(spendRows(26), monthly().items, bills, today),
      ...yearlySetAside(bills, cfg.allocation.annualIrregulars ?? 0),
    };
  });

// excluded from spending, and not a bill either
const NOT_BILLS = new Set(['Transfer', 'Cash withdrawal', 'Investing']);

// only pay that lands on this account; invoices, gifts and other income are not something to count on
const payGroups = (): string[] => {
  const { incomeGroups } = getConfig().wallet;
  return incomeGroups.includes('Salary') ? ['Salary'] : incomeGroups;
};
const incomeOn = (account: string, groups: string[]) => records(13)
  .filter((r) => r.type === 'Income' && r.account === account && groups.includes(r.grp))
  .map((r) => ({ day: athensDay(r.dateUtc), cents: r.amountCents }));

export const forecastOutlook = (): { account: string | null; forecast: Forecast | null } =>
  daily('forecast', (today) => {
    const cfg = getConfig();
    const account = cfg.allocation.payrollAccount || null;
    const balance = account
      ? (db.prepare('SELECT balance_cents AS cents FROM accounts WHERE name=?').get(account) as { cents: number | null } | undefined)?.cents
      : null;
    if (balance === null || balance === undefined) return { account, forecast: null };

    const { excludedGroups, completeFrom } = cfg.wallet;
    const spend = spendRows(13);
    const spent = new Set(spend.map((r) => r.id));
    // loans leave the account too
    const bills = activeBills(records(13).filter((r) => r.type === 'Expenses' && (spent.has(r.id) || (excludedGroups.includes(r.grp) && !NOT_BILLS.has(r.grp)))), today);

    const billed = new Set(bills.flatMap((b) => b.rows.map((r) => r.id)));
    const totals: number[] = [];
    for (const back of [1, 2, 3]) {
      const month = monthBack(today, back);
      const rows = spend.filter((r) => r.month === month);
      if (!rows.length || (completeFrom && month < completeFrom)) continue;
      totals.push(rows.reduce((sum, r) => (billed.has(r.id) ? sum : sum - r.amountCents), 0));
    }

    const salaryCents = cfg.income.netSalaryPerMonth;
    return {
      account,
      forecast: forecast({
        today,
        balanceCents: balance,
        paydays: paydays(incomeOn(account!, payGroups()), salaryCents, today),
        bonusMonths: cfg.income.bonusMonths,
        salaryCents,
        bills: bills.map((b) => b.item),
        yearly: cfg.yearlyBills ?? [],
        usualMonthlyCents: usualMonthly(totals),
        // a bonus can come under a note no keyword knows
        recentIncome: incomeOn(account!, [...payGroups(), 'Income']).filter((i) => i.day <= today && daysBetween(i.day, today) <= 40),
      }),
    };
  });

export const monthGroupSpend = (month: string): Record<string, number> =>
  memo(`groupSpend:${month}`, () => Object.fromEntries(Object.entries(spendSummary()[month] ?? {}).map(([g, c]) => [g, c.cents])));
export const monthTyped = (month: string): Record<string, number> =>
  memo(`typed:${month}`, () => Object.fromEntries((db.prepare('SELECT key, cents FROM core_actuals WHERE month=?').all(month) as { key: string; cents: number }[]).map((r) => [r.key, r.cents])));
const statusOf = (month: string) => monthStatus(getConfig(), monthGroupSpend(month), monthTyped(month), linkedByMonth()[month], incomeByMonth()[month], bigBuys()[month]);
const daysIn = (month: string): number => Number(clampedDay(Number(month.slice(0, 4)), Number(month.slice(5)), 31).slice(8));

export const cashCount = (): CashCount | null => {
  const row = db.prepare("SELECT value FROM sync_state WHERE key='cash_count'").get() as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as CashCount) : null;
};

/** What the last count leaves in the pocket, now or at the end of an Athens day; null before a count. */
export function pocketCents(day?: string): number | null {
  const count = cashCount();
  if (!count || (day && day < athensDay(count.at))) return null;
  const sum = () => pocket({
    count,
    records: baseRows().filter((r) => r.account === 'Cash' && r.isDup === 0 && (!day || athensDay(r.dateUtc) <= day)).map((r) => ({ ...r, isDup: false })),
  });
  // only today's figure is kept: one entry per past day would push everything else out of the cache
  return day ? sum() : stored(`pocket:${count.at}:${count.cents}`, sum);
}

/** Visible accounts. Counted cash replaces Wallet's own figure, so every screen shows the same Cash. */
export function accountRows(): { id: string; name: string; balanceCents: number | null; currency: string; updatedAt: string }[] {
  const { hiddenAccounts } = getConfig().allocation;
  const rows = db.prepare('SELECT id, name, balance_cents AS balanceCents, currency, updated_at AS updatedAt FROM accounts ORDER BY name').all() as ReturnType<typeof accountRows>;
  return rows.filter((a) => !hiddenAccounts.includes(a.name)).map((a) => (a.name === 'Cash' ? { ...a, balanceCents: pocketCents() ?? a.balanceCents } : a));
}

export function monthCloseOutlook(month: string): { transfers: Transfer[]; done: string[] } {
  const balances = Object.fromEntries(accountRows().map((a) => [a.name, a.balanceCents ?? 0]));
  const row = db.prepare('SELECT json FROM month_close WHERE month=?').get(month) as { json: string } | undefined;
  return { transfers: monthClose(getConfig(), balances, statusOf(month)), done: row ? JSON.parse(row.json) : [] };
}

export function paydayOutlook(): { account: string | null; plan: PaydayPlan | null } {
  const { account, forecast: f } = forecastOutlook();
  if (!account || !f) return { account, plan: null };
  const today = athensDay();
  const salary = getConfig().income.netSalaryPerMonth;
  return {
    account,
    plan: paydayPlan({
      today,
      balanceCents: f.days[0]!.cents,
      forecast: f,
      // the same threshold as for paydays, so a small refund filed as salary is not payday
      salaries: daily(`salaries:${account}`, () => incomeOn(account, payGroups()).filter((i) => i.cents > 0 && i.cents * 5 >= salary)),
      ...monthCloseOutlook(monthBack(today, 1)),
    }),
  };
}

export const limitFacts = (): { month: string; limits: CloseLimit[] } =>
  daily('limits', (today) => {
    const month = today.slice(0, 7);
    return { month, limits: closeLimits(capsFor(month, getConfig()), monthGroupSpend(month)) };
  });

export const noticesOutlook = (): Notice[] => {
  const cfg = getConfig();
  const count = cfg.allocation.hiddenAccounts.includes('Cash') ? null : cashCount();
  // a count writes sync_state, which keeps the cache, so its time is part of the key
  return daily(`notices:${count?.at}`, (today) => {
    const { completeFrom } = cfg.wallet;
    const rows = spendRows(7);
    const ofMonth = (back: number) => {
      const month = monthBack(today, back);
      return completeFrom && back && month < completeFrom ? [] : rows.filter((r) => r.month === month);
    };
    return notices({
      today,
      salaryCents: cfg.income.netSalaryPerMonth,
      belowZeroDay: forecastOutlook().forecast?.belowZeroDay ?? null,
      recurring: monthly().items,
      yearly: nextYearly(cfg.yearlyBills ?? [], today),
      rows,
      hot: trendToDay(ofMonth(0), [1, 2, 3].map(ofMonth).filter((m) => m.length), Number(today.slice(8))),
      limits: limitFacts().limits,
      hasLastMonth: ofMonth(1).length > 0,
      cashCountedOn: count && athensDay(count.at),
      dismissed: dismissedKeys(),
    });
  });
};

/** What the daily alerts look at. */
export function dailyFacts(): { billsTomorrow: number; yearlyInWeek: number; paidOn: string | null; lastSync: string | null } {
  const today = athensDay();
  const yearly = nextYearly(getConfig().yearlyBills ?? [], today);
  // read outside any cache: a sync that changed nothing writes only sync_state
  const sync = db.prepare("SELECT value FROM sync_state WHERE key='last_sync'").get() as { value: string } | undefined;
  return {
    billsTomorrow: [...monthly().items, ...yearly].filter((b) => daysBetween(today, b.nextDay) === 1).length,
    yearlyInWeek: yearly.filter((b) => daysBetween(today, b.nextDay) === 7).length,
    paidOn: paydayOutlook().plan?.paidOn ?? null,
    lastSync: sync?.value ?? null,
  };
}

export const dismissNotice = (key: string): void => {
  db.prepare('INSERT OR REPLACE INTO notice_dismissed (key, day) VALUES (?, ?)').run(key, athensDay());
};

/** `name`: how past records spell a note that only sounds like them. */
export function suggest(note: string): { group: string | null; category: string | null; name?: string } {
  if (!note) return { group: null, category: null };
  const past = records(24).filter((r) => r.type === 'Expenses' && r.grp !== 'Other');
  const rec: Rec = {
    id: 0, source: 'manual', account: '', category: '', amountCents: -1, type: 'Expenses', paymentType: '', note, dateUtc: '', groupOverride: null,
  };
  const keyword = classify(rec, getConfig());
  const similar = suggestGroup(rec, past.map((r) => ({ note: r.note, group: r.grp })));
  const known = similar && similar.confidence >= 0.5 ? similar.group : null;
  const excluded = getConfig().wallet.excludedGroups;
  const alike = known ? null : soundsLike(note, past.filter((r) => r.note && !excluded.includes(r.grp)));
  const group = keyword !== 'Other' ? keyword : known ?? alike?.match.grp ?? null;
  const name = alike?.whole ? alike.match.note : undefined;

  const merchant = merchantOf(alike?.match.note ?? note);
  const counts = new Map<string, number>();
  for (const r of past) if (merchant && r.category && merchantOf(r.note) === merchant) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
  const category = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { group, category, ...(name && { name }) };
}

export const highlightsOutlook = (year: number): YearHighlights =>
  daily(`highlights:${year}`, (today) => {
    const cfg = getConfig();
    const from = cfg.allocation.oneOffFrom;
    const linked = new Set((db.prepare('SELECT record_id AS id FROM core_links').all() as { id: number }[]).map((r) => r.id));
    // as in monthStatus: only fun and unplanned spending has one-offs
    const planned = plannedGroups(cfg);
    const free = (grp: string) => cfg.allocation.funGroups.includes(grp) || !planned.has(grp);
    const rows = baseRows()
      .filter((r) => r.type === 'Expenses' && isSpend({ ...r, isDup: r.isDup === 1 }, cfg))
      .map((r) => ({ day: athensDay(r.dateUtc), note: r.note ?? '', cents: -r.amountCents, oneOff: !!from && -r.amountCents >= from && !linked.has(r.id) && free(r.grp) }));
    return yearHighlights(rows, year, today);
  });

export const weeklyFacts = (): WeeklyFacts =>
  daily('weekly', (today) => {
    const cfg = getConfig();
    const month = today.slice(0, 7);
    const budget = monthVerdict(cfg, statusOf(month), { day: Number(today.slice(8)), total: daysIn(month), current: true }).level;
    // a late monthly payment still counts as due
    const billsDue = [...monthly().items.filter((i) => !i.late), ...nextYearly(cfg.yearlyBills ?? [], today)].filter((b) => daysBetween(today, b.nextDay) <= 6).length;
    return { budget, billsDue, notices: noticesOutlook().length };
  });
