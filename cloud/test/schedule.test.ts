import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { canRunSync, nextAlarmAt, sendDaily, sendLimits, sendQuestions, sendReminders, sendWeekly, SYNC_INTERVAL_MS } from '../src/schedule.ts';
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
  assert.deepEqual(sent[0].payload, { title: 'Stretch', body: 'Hold', tag: 'a', url: '/habits', habit: { id: 'a', day: '2026-07-10' } });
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

// Athens is UTC+3 in July
const quiet = { billsTomorrow: 0, yearlyInWeek: 0, paidOn: null as string | null, lastSync: null as string | null };
const both = { bills: true, payday: true };
const daily = () => {
  const { sqlite, db } = setup();
  sqlite.prepare("DELETE FROM push_subscriptions WHERE endpoint LIKE '%gone%'").run();
  const sent: any[] = [];
  const run = (iso: string, facts: Partial<typeof quiet> = {}, enabled = both) =>
    sendDaily(db, () => ({ ...quiet, ...facts }), enabled, keys, t(iso), async (_, payload) => (sent.push(JSON.parse(payload)), 201));
  const state = () => {
    const row = sqlite.prepare("SELECT value FROM sync_state WHERE key='daily_alerts'").get() as { value: string } | undefined;
    return row && JSON.parse(row.value);
  };
  return { db, sent, run, state };
};

test('daily: only between 09:00 and 21:00 Athens, once a day, no facts otherwise', async () => {
  const { db, run, state } = daily();
  for (const iso of ['2026-07-10T05:59:59Z', '2026-07-10T18:00:00Z']) await sendDaily(db, noFacts, both, keys, t(iso));
  assert.equal(state(), undefined);
  await run('2026-07-10T06:00:00Z');
  assert.deepEqual(state(), { day: '2026-07-10', paidOn: null, stale: false });
  await sendDaily(db, noFacts, both, keys, t('2026-07-10T17:59:59Z'));
});

test('daily: bills tomorrow and in a week in one notification, unless switched off', async () => {
  const { sent, run } = daily();
  await run('2026-07-10T07:00:00Z', { billsTomorrow: 1, yearlyInWeek: 2 });
  await run('2026-07-11T07:00:00Z', { billsTomorrow: 2 }, { bills: false, payday: true });
  await run('2026-07-12T07:00:00Z', { yearlyInWeek: 1 });
  assert.deepEqual(sent, [
    { title: 'Your bills', body: '1 bill is due tomorrow. 2 yearly bills are due in a week.', tag: 'bills', url: '/recurring' },
    { title: 'Your bills', body: '1 yearly bill is due in a week.', tag: 'bills', url: '/recurring' },
  ]);
});

test('daily: each pay is told once, and not on the first run', async () => {
  const { sent, run, state } = daily();
  await run('2026-07-10T07:00:00Z', { paidOn: '2026-07-09' });
  assert.deepEqual(sent, []);
  await run('2026-07-11T07:00:00Z');
  await run('2026-07-12T07:00:00Z', { paidOn: '2026-07-09' });
  assert.deepEqual(sent, []);
  await run('2026-08-10T07:00:00Z', { paidOn: '2026-08-10' });
  assert.deepEqual(sent, [{ title: 'Your pay has arrived', body: 'Pip has a plan for it.', tag: 'payday', url: '/month' }]);
  await run('2026-09-10T07:00:00Z', { paidOn: '2026-09-10' }, { bills: true, payday: false });
  assert.equal(sent.length, 1);
  assert.equal(state().paidOn, '2026-09-10');
});

test('daily: a stopped sync is told once, then again only after a success', async () => {
  const { sent, run } = daily();
  const old = '2026-07-09T06:00:00Z';
  await run('2026-07-10T07:00:00Z', { lastSync: old });
  await run('2026-07-11T07:00:00Z', { lastSync: old });
  assert.deepEqual(sent, [{ title: 'Your budget', body: 'Syncing has stopped. Open the app to check it.', tag: 'sync', url: '/month' }]);
  await run('2026-07-12T07:00:00Z', { lastSync: '2026-07-12T06:00:00Z' });
  await run('2026-07-13T07:00:00Z', { lastSync: '2026-07-12T06:00:00Z' });
  assert.equal(sent.length, 2);
});

test('daily: written before sending, so a failed send is not repeated', async () => {
  const { db, state } = daily();
  await sendDaily(db, () => ({ ...quiet, billsTomorrow: 1 }), both, keys, t('2026-07-10T07:00:00Z'), async () => {
    assert.equal(state().day, '2026-07-10');
    return 201;
  });
});

const ask = (id: number, groups = ['Fun', 'Pets']) => ({ id, at: '2026-07-10T06:00:00Z', text: `€5.00, Shop ${id}, Fri 10 Jul`, groups });
const asking = () => {
  const { sqlite, db } = setup();
  sqlite.prepare("DELETE FROM push_subscriptions WHERE endpoint LIKE '%gone%'").run();
  const sent: any[] = [];
  const run = (iso: string, list: ReturnType<typeof ask>[], enabled = true) =>
    sendQuestions(db, () => list, enabled, keys, t(iso), async (_, payload) => (sent.push(JSON.parse(payload)), 201));
  return { sqlite, db, sent, run };
};

test('questions: the first run only records, then each payment is asked once, two a day', async () => {
  const { sent, run } = asking();
  await run('2026-07-10T07:00:00Z', [ask(1)]);
  assert.equal(sent.length, 0);
  await run('2026-07-10T08:00:00Z', [ask(4), ask(3), ask(2), ask(1)]);
  assert.deepEqual(sent.map((s) => s.ask.id), [4, 3]);
  assert.deepEqual(sent[0], { title: 'What was this?', body: '€5.00, Shop 4, Fri 10 Jul', tag: 'ask-4', url: '/inbox', ask: { id: 4, at: '2026-07-10T06:00:00Z', groups: ['Fun', 'Pets'] } });
  await run('2026-07-10T09:00:00Z', [ask(2)]);
  assert.equal(sent.length, 2);
  await run('2026-07-11T07:00:00Z', [ask(4), ask(2), ask(1), ask(5, [])]);
  assert.deepEqual(sent.map((s) => s.ask.id), [4, 3, 2]);
});

test('questions: quiet at night, and turning it off forgets, so turning it on never sends a backlog', async () => {
  const { sent, run, sqlite } = asking();
  await run('2026-07-10T07:00:00Z', []);
  await run('2026-07-10T05:59:00Z', [ask(1)]); // 08:59 local
  await run('2026-07-10T18:00:00Z', [ask(1)]); // 21:00 local
  await run('2026-07-10T08:00:00Z', [ask(1)], false);
  assert.equal(sqlite.prepare("SELECT 1 FROM sync_state WHERE key='questions'").get(), undefined);
  await run('2026-07-10T09:00:00Z', [ask(1)]);
  await run('2026-07-10T10:00:00Z', [ask(1)]);
  assert.deepEqual(sent, []);
});

test('questions: wait while a sync has records that are not classified yet', async () => {
  const { sent, run, sqlite } = asking();
  await run('2026-07-10T07:00:00Z', []);
  sqlite.prepare("INSERT INTO sync_state VALUES ('pipeline_dirty', '1')").run();
  await run('2026-07-10T08:00:00Z', [ask(1)]);
  assert.equal(sent.length, 0);
  sqlite.prepare("DELETE FROM sync_state WHERE key='pipeline_dirty'").run();
  await run('2026-07-10T09:00:00Z', [ask(1)]);
  assert.equal(sent.length, 1);
});

test('questions: off never reads payments; written before sending, so a failed send is not repeated', async () => {
  const { db, run, sqlite } = asking();
  await sendQuestions(db, () => assert.fail('must not read'), false, keys, t('2026-07-10T07:00:00Z'));
  await run('2026-07-10T07:00:00Z', []);
  await sendQuestions(db, () => [ask(1)], true, keys, t('2026-07-10T08:00:00Z'), async () => {
    assert.deepEqual(JSON.parse(String(sqlite.prepare("SELECT value FROM sync_state WHERE key='questions'").get()!.value)).ids, [1]);
    return 201;
  });
});
