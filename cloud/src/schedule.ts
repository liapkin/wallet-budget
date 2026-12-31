import type { SyncJob } from '../../shared/src/sync-job.ts';
import { athensDay, athensLocalToUtc } from '../../shared/src/month.ts';
import { dueReminders } from '../../shared/src/habits.ts';
import { billsText, nextWeeklyAt, weeklyDue, weeklyText } from '../../shared/src/weekly.ts';
import type { dailyFacts, limitFacts, WeeklyFacts } from '../../server/src/outlook.ts';
import type { Question } from '../../shared/src/ask.ts';
import type { Habit } from '../../shared/src/types.ts';
import type { Database } from '../../server/src/runtime.ts';
import { sendPush, type PushSubscription, type VapidKeys } from './push.ts';

export const SYNC_INTERVAL_MS = 3_600_000;

/** Running jobs resume at Retry-After else in 1s; finished or failed jobs wait for the hourly mark. */
export const nextAlarmAt = (job: Pick<SyncJob, 'status' | 'nextRetryAt'>, now: number): number => {
  if (job.status !== 'running') return now + SYNC_INTERVAL_MS;
  const retry = job.nextRetryAt ? Date.parse(job.nextRetryAt) : NaN;
  return Number.isFinite(retry) ? Math.max(retry, now) : now + 1_000;
};

export const canRunSync = (state: { ready: boolean; migrationEnabled: boolean; recoveryEnabled: boolean }): boolean =>
  state.ready && !state.migrationEnabled && !state.recoveryEnabled;

const subscriptions = (db: Database): PushSubscription[] =>
  (db.prepare('SELECT json FROM push_subscriptions').all() as { json: string }[]).map((r) => JSON.parse(r.json) as PushSubscription);

/** One failing device does not stop the others. Subscriptions reported gone (404/410) are deleted. */
async function sendToAll(db: Database, subs: PushSubscription[], payload: string, keys: VapidKeys, send: typeof sendPush): Promise<void> {
  for (const sub of subs) {
    try {
      const status = await send(sub, payload, keys);
      if (status === 404 || status === 410) db.prepare('DELETE FROM push_subscriptions WHERE endpoint=?').run(sub.endpoint);
    } catch (e) {
      console.error('push failed:', (e as Error).name); // the message could carry the endpoint
    }
  }
}

/**
 * Sends one notification per habit due since the last check, then records the check.
 * The first run only records it, so enabling reminders never replays earlier times.
 */
export async function sendReminders(
  db: Database, habits: Habit[], keys: VapidKeys | undefined, now: number, send: typeof sendPush = sendPush,
): Promise<void> {
  const state = db.prepare("SELECT value FROM sync_state WHERE key='reminder_check_at'").get() as { value: string } | undefined;
  db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('reminder_check_at', ?)").run(new Date(now).toISOString());
  if (!state || !keys || !habits.length) return;
  const nowIso = new Date(now).toISOString();
  const done = (db.prepare('SELECT habit FROM habit_log WHERE day=?').all(athensDay(nowIso)) as { habit: string }[]).map((r) => r.habit);
  const due = dueReminders(habits, state.value, nowIso, done);
  const subs = subscriptions(db);
  const day = athensDay(nowIso);
  for (const habit of due) {
    await sendToAll(db, subs, JSON.stringify({ title: habit.name, body: habit.note ?? '', tag: habit.id, url: '/habits', habit: { id: habit.id, day } }), keys, send);
  }
}

/** Sends the weekly summary when its time has passed. The first run only records the check. */
export async function sendWeekly(
  db: Database, facts: () => WeeklyFacts, enabled: boolean, keys: VapidKeys | undefined, now: number, send: typeof sendPush = sendPush,
): Promise<void> {
  const state = db.prepare("SELECT value FROM sync_state WHERE key='weekly_check_at'").get() as { value: string } | undefined;
  // the alarm can run every second, so the check is written only when a summary time has passed since the last one;
  // it is written before sending, so a retry never sends twice, and also when nothing is sent, so nothing is replayed
  if (state && nextWeeklyAt(state.value) > now) return;
  const nowIso = new Date(now).toISOString();
  db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('weekly_check_at', ?)").run(nowIso);
  if (!state || !enabled || !keys || !weeklyDue(state.value, nowIso)) return;
  const subs = subscriptions(db);
  if (!subs.length) return;
  await sendToAll(db, subs, JSON.stringify({ ...weeklyText(facts()), tag: 'weekly', url: '/month' }), keys, send);
}

/**
 * One notification when a spending limit is newly close. Each group is told once a month.
 * The first run only records, so turning this on never reports what is already there.
 */
export async function sendLimits(
  db: Database, facts: () => ReturnType<typeof limitFacts>, enabled: boolean, keys: VapidKeys | undefined, send: typeof sendPush = sendPush,
): Promise<void> {
  const row = db.prepare("SELECT value FROM sync_state WHERE key='limit_alerts'").get() as { value: string } | undefined;
  const state = row ? (JSON.parse(row.value) as { month: string; groups: string[] }) : null;
  const { month, limits } = facts();
  const told = state?.month === month ? state.groups : [];
  const fresh = limits.filter((l) => !told.includes(l.group));
  // the alarm can run every second, so nothing is written without news; it is written before sending, so a retry never sends twice
  if (state && !fresh.length) return;
  db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('limit_alerts', ?)")
    .run(JSON.stringify({ month, groups: [...told, ...fresh.map((l) => l.group)] }));
  if (!state || !enabled || !keys) return;
  const body = fresh.every((l) => l.over) ? 'A spending limit is used up.' : 'A spending limit is close.';
  await sendToAll(db, subscriptions(db), JSON.stringify({ title: 'Your budget', body, tag: 'limit', url: '/month' }), keys, send);
}

const localHour = (now: number, hour: number): number => {
  const [y, m, d] = athensDay(new Date(now).toISOString()).split('-').map(Number) as [number, number, number];
  return Date.parse(athensLocalToUtc(y, m, d, hour, 0, 0));
};
const MAX_QUESTIONS = 2;

/**
 * Asks what a payment was, at most two a day between 09:00 and 21:00, each payment once.
 * The first run after turning it on only records what is there. Off by default: unlike other alerts it shows amounts and shops.
 */
export async function sendQuestions(
  db: Database, facts: () => Question[], enabled: boolean, keys: VapidKeys | undefined, now: number, send: typeof sendPush = sendPush,
): Promise<void> {
  const row = db.prepare("SELECT value FROM sync_state WHERE key='questions'").get() as { value: string } | undefined;
  if (!enabled) {
    // forgotten, so turning it on again starts fresh
    if (row) db.prepare("DELETE FROM sync_state WHERE key='questions'").run();
    return;
  }
  if (!keys || now < localHour(now, 9) || now >= localHour(now, 21)) return;
  // a sync is halfway: new records have no group and duplicates are not marked yet
  if (db.prepare("SELECT 1 FROM sync_state WHERE key='pipeline_dirty'").get()) return;
  const day = athensDay(new Date(now).toISOString());
  const state = row ? (JSON.parse(row.value) as { day: string; sent: number; ids: number[] }) : null;
  const sent = state?.day === day ? state.sent : 0;
  if (sent >= MAX_QUESTIONS) return;
  const all = facts();
  const fresh = state ? all.filter((q) => q.groups.length && !state.ids.includes(q.id)).slice(0, MAX_QUESTIONS - sent) : [];
  if (state && !fresh.length) return;
  const ids = [...(state?.ids ?? []), ...(state ? fresh : all).map((q) => q.id)].slice(-200);
  // written before sending, so a retry never asks twice
  db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('questions', ?)").run(JSON.stringify({ day, sent: sent + fresh.length, ids }));
  const subs = subscriptions(db);
  for (const q of fresh) {
    await sendToAll(db, subs, JSON.stringify({ title: 'What was this?', body: q.text, tag: `ask-${q.id}`, url: '/inbox', ask: { id: q.id, at: q.at, groups: q.groups } }), keys, send);
  }
}

/** Once a day, between 09:00 and 21:00 Athens: bills coming up, pay arriving, syncing stopped. */
export async function sendDaily(
  db: Database, facts: () => ReturnType<typeof dailyFacts>, enabled: { bills: boolean; payday: boolean }, keys: VapidKeys | undefined,
  now: number, send: typeof sendPush = sendPush,
): Promise<void> {
  const day = athensDay(new Date(now).toISOString());
  if (now < localHour(now, 9) || now >= localHour(now, 21)) return;
  const row = db.prepare("SELECT value FROM sync_state WHERE key='daily_alerts'").get() as { value: string } | undefined;
  const state = row ? (JSON.parse(row.value) as { day: string; paidOn: string | null; stale: boolean }) : null;
  if (state?.day === day) return;
  const f = facts();
  const stale = !!f.lastSync && now - Date.parse(f.lastSync) > 12 * 3_600_000; // checked once a day, so a day here could mean two
  // written before sending, so a retry never sends twice; the last pay is kept so the same one is never told again
  db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('daily_alerts', ?)")
    .run(JSON.stringify({ day, paidOn: f.paidOn ?? state?.paidOn ?? null, stale }));
  if (!keys) return;
  const messages: { title: string; body: string; tag: string; url: string }[] = [];
  const bills = billsText(f);
  if (enabled.bills && bills) messages.push({ title: 'Your bills', body: bills, tag: 'bills', url: '/recurring' });
  if (enabled.payday && state && f.paidOn && f.paidOn !== state.paidOn) {
    messages.push({ title: 'Your pay has arrived', body: 'Pip has a plan for it.', tag: 'payday', url: '/month' });
  }
  if (stale && !state?.stale) {
    messages.push({ title: 'Your budget', body: 'Syncing has stopped. Open the app to check it.', tag: 'sync', url: '/month' });
  }
  const subs = subscriptions(db);
  for (const message of messages) await sendToAll(db, subs, JSON.stringify(message), keys, send);
}
