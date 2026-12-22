import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { canRunSync, nextAlarmAt, sendLimits, sendReminders, sendWeekly, SYNC_INTERVAL_MS } from '../src/schedule.ts';
import type { Database } from '../../server/src/runtime.ts';
import type { PushSubscription } from '../src/push.ts';

test('finished and failed jobs re-arm one hour out, never sooner', () => {
  for (const status of ['succeeded', 'failed', 'idle'] as const) assert.equal(nextAlarmAt({ status }, 1_000), 1_000 + SYNC_INTERVAL_MS);
});

test('running jobs keep Retry-After, else step again in 1s', () => {
  assert.equal(nextAlarmAt({ status: 'running', nextRetryAt: new Date(9_000).toISOString() }, 1_000), 9_000);
  assert.equal(nextAlarmAt({ status: 'running', nextRetryAt: new Date(500).toISOString() }, 1_000), 1_000);
  assert.equal(nextAlarmAt({ status: 'running' }, 1_000), 2_000);
  assert.equal(nextAlarmAt({ status: 'running', nextRetryAt: 'junk' }, 1_000), 2_000);
});

test('sync runs only when finalized and migration and recovery are off', () => {
  assert.equal(canRunSync({ ready: true, migrationEnabled: false, recoveryEnabled: false }), true);
  assert.equal(canRunSync({ ready: false, migrationEnabled: false, recoveryEnabled: false }), false);
  assert.equal(canRunSync({ ready: true, migrationEnabled: true, recoveryEnabled: false }), false);
  assert.equal(canRunSync({ ready: true, migrationEnabled: false, recoveryEnabled: true }), false);
});

const keys = { publicKey: 'p', privateKey: 'k', subject: 'mailto:o@example.test' };
const habits = [{ id: 'a', name: 'Stretch', note: 'Hold', time: '07:30' }, { id: 'b', name: 'Read', time: '07:30' }];
const setup = () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE habit_log (day TEXT, habit TEXT, PRIMARY KEY(day, habit));
    CREATE TABLE push_subscriptions (endpoint TEXT PRIMARY KEY, json TEXT);`);
  for (const endpoint of ['https://ok.test/1', 'https://gone.test/2'])
    sqlite.prepare('INSERT INTO push_subscriptions VALUES (?, ?)').run(endpoint, JSON.stringify({ endpoint, keys: { p256dh: 'x', auth: 'y' } }));
  return { sqlite, db: sqlite as unknown as Database };
};
const t = (iso: string) => Date.parse(iso);

test('reminders: first run only records the check time', async () => {
  const { sqlite, db } = setup();
  const sent: string[] = [];
  await sendReminders(db, habits, keys, t('2026-07-10T04:31:00Z'), async (s) => (sent.push(s.endpoint), 201));
  assert.deepEqual(sent, []);
  assert.deepEqual({ ...sqlite.prepare("SELECT value FROM sync_state WHERE key='reminder_check_at'").get() }, { value: '2026-07-10T04:31:00.000Z' });
});

test('reminders: one push per due habit and subscription, skips done habits, drops gone subscriptions', async () => {
  const { sqlite, db } = setup();
  sqlite.prepare("INSERT INTO sync_state VALUES ('reminder_check_at', '2026-07-10T04:00:00.000Z')").run();
  sqlite.prepare("INSERT INTO habit_log VALUES ('2026-07-10', 'b')").run();
  const sent: { endpoint: string; payload: any }[] = [];
  await sendReminders(db, habits, keys, t('2026-07-10T05:00:00Z'), async (s: PushSubscription, payload) => {
    sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
    return s.endpoint.includes('gone') ? 410 : 201;
  });
  assert.deepEqual(sent.map((x) => x.endpoint), ['https://ok.test/1', 'https://gone.test/2']);
  assert.deepEqual(sent[0].payload, { title: 'Stretch', body: 'Hold', tag: 'a', url: '/habits' });
  assert.deepEqual(sqlite.prepare('SELECT endpoint FROM push_subscriptions').all().map((r) => ({ ...r })), [{ endpoint: 'https://ok.test/1' }]);
  assert.deepEqual({ ...sqlite.prepare("SELECT value FROM sync_state WHERE key='reminder_check_at'").get() }, { value: '2026-07-10T05:00:00.000Z' });
});

test('reminders: no keys or no habits sends nothing but still advances the check', async () => {
  for (const [h, k] of [[habits, undefined], [[], keys]] as const) {
    const { sqlite, db } = setup();
    sqlite.prepare("INSERT INTO sync_state VALUES ('reminder_check_at', '2026-07-10T04:00:00.000Z')").run();
    await sendReminders(db, [...h], k, t('2026-07-10T05:00:00Z'), async () => assert.fail('must not send'));
    assert.deepEqual({ ...sqlite.prepare("SELECT value FROM sync_state WHERE key='reminder_check_at'").get() }, { value: '2026-07-10T05:00:00.000Z' });
  }
});

// 2026-07-12 is a Sunday; 18:00 Athens is 15:00 UTC
const facts = () => ({ budget: 'within' as const, billsDue: 1, notices: 0 });
const noFacts = () => assert.fail('facts must not be computed');
const checkedAt = (sqlite: DatabaseSync) => (sqlite.prepare("SELECT value FROM sync_state WHERE key='weekly_check_at'").get() as { value: string }).value;

test('weekly: first run silent, then once per week, no writes in between', async () => {
  const { sqlite, db } = setup();
  const sent: any[] = [];
  const send = async (_: PushSubscription, payload: string) => (sent.push(JSON.parse(payload)), 201);
  await sendWeekly(db, noFacts, true, keys, t('2026-07-12T16:00:00Z'), send);
  assert.equal(checkedAt(sqlite), '2026-07-12T16:00:00.000Z');
  await sendWeekly(db, noFacts, true, keys, t('2026-07-19T14:59:00Z'), send);
  assert.equal(checkedAt(sqlite), '2026-07-12T16:00:00.000Z');
  await sendWeekly(db, facts, true, keys, t('2026-07-19T15:00:00Z'), send);
  await sendWeekly(db, noFacts, true, keys, t('2026-07-19T15:00:01Z'), send);
  assert.deepEqual(sent.map((p) => [p.title, p.tag, p.url]), [['Your week', 'weekly', '/month'], ['Your week', 'weekly', '/month']]);
  assert.match(sent[0].body, /1 bill due this week/);
});

test('weekly: disabled or without keys sends nothing and does not replay later', async () => {
  for (const [enabled, k] of [[false, keys], [true, undefined]] as const) {
    const { sqlite, db } = setup();
    sqlite.prepare("INSERT INTO sync_state VALUES ('weekly_check_at', '2026-07-10T00:00:00.000Z')").run();
    await sendWeekly(db, noFacts, enabled, k, t('2026-07-12T15:01:00Z'), async () => assert.fail('must not send'));
    await sendWeekly(db, noFacts, true, keys, t('2026-07-12T15:02:00Z'), async () => assert.fail('must not send'));
    assert.equal(checkedAt(sqlite), '2026-07-12T15:01:00.000Z');
  }
});

test('weekly: a gone device is removed, a throwing one does not stop the others', async () => {
  const { sqlite, db } = setup();
  sqlite.prepare("INSERT INTO push_subscriptions VALUES (?, ?)").run('https://last.test/3', JSON.stringify({ endpoint: 'https://last.test/3', keys: { p256dh: 'x', auth: 'y' } }));
  sqlite.prepare("INSERT INTO sync_state VALUES ('weekly_check_at', '2026-07-10T00:00:00.000Z')").run();
  const sent: string[] = [];
  const logged = console.error;
  console.error = () => {};
  try {
    await sendWeekly(db, facts, true, keys, t('2026-07-12T15:00:00Z'), async (s) => {
      sent.push(s.endpoint);
      if (s.endpoint.includes('ok')) throw new Error('network');
      return s.endpoint.includes('gone') ? 410 : 201;
    });
  } finally {
    console.error = logged;
  }
  assert.deepEqual(sent, ['https://ok.test/1', 'https://gone.test/2', 'https://last.test/3']);
  assert.deepEqual(sqlite.prepare('SELECT endpoint FROM push_subscriptions ORDER BY endpoint').all().map((r) => r.endpoint), ['https://last.test/3', 'https://ok.test/1']);
});

const close = (group: string, over = false) => ({ group, cents: over ? 1100 : 900, limit: 1000, over });
const limitsOf = (month: string, ...limits: ReturnType<typeof close>[]) => () => ({ month, limits });
const told = (sqlite: DatabaseSync) => JSON.parse((sqlite.prepare("SELECT value FROM sync_state WHERE key='limit_alerts'").get() as { value: string }).value);

test('limits: the first run only records, then one notification per run, once per group and month', async () => {
  const { sqlite, db } = setup();
  sqlite.prepare("DELETE FROM push_subscriptions WHERE endpoint LIKE '%gone%'").run();
  const sent: { body: string }[] = [];
  const send = async (_: PushSubscription, payload: string) => { sent.push(JSON.parse(payload)); return 201; };
  await sendLimits(db, limitsOf('2026-07', close('Fun')), true, keys, send);
  assert.equal(sent.length, 0);
  await sendLimits(db, limitsOf('2026-07', close('Fun', true), close('Pets', true), close('Books')), true, keys, send);
  await sendLimits(db, limitsOf('2026-07', close('Fun', true), close('Pets', true), close('Books', true)), true, keys, send);
  assert.deepEqual(sent, [{ title: 'Your budget', body: 'A spending limit is close.', tag: 'limit', url: '/month' }]);
  assert.deepEqual(told(sqlite), { month: '2026-07', groups: ['Fun', 'Pets', 'Books'] });
  await sendLimits(db, limitsOf('2026-08', close('Fun', true)), true, keys, send);
  assert.equal(sent.at(-1)!.body, 'A spending limit is used up.');
  assert.equal(sent.length, 2);
});

test('limits: disabled or without keys records and does not replay later', async () => {
  for (const [enabled, k] of [[false, keys], [true, undefined]] as const) {
    const { db } = setup();
    const never = async () => assert.fail('must not send');
    await sendLimits(db, limitsOf('2026-07'), true, keys, never);
    await sendLimits(db, limitsOf('2026-07', close('Fun')), enabled, k, never);
    await sendLimits(db, limitsOf('2026-07', close('Fun')), true, keys, never);
  }
});
