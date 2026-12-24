import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code = readFileSync(new URL('../../web/public/sw.js', import.meta.url), 'utf8');

/** The service worker with a fake scope; `answer` is what the server says to Done. */
function worker(answer: () => Promise<{ ok: boolean }>) {
  const on: Record<string, (e: any) => void> = {};
  const calls: any[] = [];
  runInNewContext(code, {
    URL,
    self: {
      addEventListener: (type: string, fn: (e: any) => void) => (on[type] = fn),
      registration: { showNotification: async (title: string, options: unknown) => void calls.push(['show', title, options]) },
      clients: { matchAll: async () => [], openWindow: async (url: string) => void calls.push(['open', url]) },
    },
    fetch: (url: string, init: unknown) => (calls.push(['fetch', url, init]), answer()),
  });
  const fire = async (type: string, event: object) => {
    let wait: Promise<unknown> | undefined;
    on[type]!({ ...event, waitUntil: (p: Promise<unknown>) => (wait = p) });
    await wait;
  };
  const click = (action: string) =>
    fire('notificationclick', { action, notification: { close() {}, data: { url: '/habits', habit: { id: 'a b', day: '2026-07-10' } } } });
  return { calls, fire, click };
}

test('only a habit reminder gets the Done button', async () => {
  const { calls, fire } = worker(async () => ({ ok: true }));
  const habit = { id: 'a', day: '2026-07-10' };
  await fire('push', { data: { json: () => ({ title: 'Stretch', habit }) } });
  await fire('push', { data: { json: () => ({ title: 'Your week' }) } });
  // copied out of the worker's realm
  const [first, second] = JSON.parse(JSON.stringify(calls)).map((c: any) => c[2]);
  assert.deepEqual(first.actions, [{ action: 'done', title: 'Done' }]);
  assert.deepEqual(first.data, { url: '/habits', habit });
  assert.equal(second.actions, undefined);
});

test('Done marks the habit without opening the app', async () => {
  const { calls, click } = worker(async () => ({ ok: true }));
  await click('done');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['fetch', '/api/habits/2026-07-10/a%20b', { method: 'PUT', redirect: 'manual', headers: { 'x-demo': '0' } }]]);
});

test('Done that fails, or a plain tap, opens Habits', async () => {
  for (const answer of [async () => ({ ok: false }), async () => Promise.reject(new Error('offline'))]) {
    const { calls, click } = worker(answer);
    await click('done');
    assert.deepEqual(calls.at(-1), ['open', '/habits']);
  }
  const { calls, click } = worker(async () => ({ ok: true }));
  await click('');
  assert.deepEqual(calls, [['open', '/habits']]);
});
