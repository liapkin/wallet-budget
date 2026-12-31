import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const root = new URL('./', import.meta.url);
const src = await readFile(new URL('public/sw.js', root), 'utf8');

function fetchHandler() {
  const listeners = {};
  const self = { location: { origin: 'https://x.test' }, addEventListener: (type, fn) => { listeners[type] = fn; } };
  const cache = { match: async () => undefined, put: async () => {}, keys: async () => [], delete: async () => {} };
  const caches = { open: async () => cache };
  const fetch = async () => { throw new Error('offline'); };
  const Response = { error: () => ({ type: 'error' }) };
  new Function('self', 'caches', 'fetch', 'Response', src)(self, caches, fetch, Response);
  return listeners.fetch;
}

function responds(url, { method = 'GET', mode = 'cors' } = {}) {
  let promise;
  fetchHandler()({ request: { url, method, mode }, respondWith(p) { promise = p; }, waitUntil() {} });
  promise?.catch(() => {});
  return promise !== undefined;
}

test('fetch handler passes through api, access, non-GET and cross-origin requests', () => {
  assert.equal(responds('https://x.test/api/x'), false);
  assert.equal(responds('https://x.test/cdn-cgi/access/authorized', { mode: 'navigate' }), false);
  assert.equal(responds('https://x.test/month', { method: 'POST', mode: 'navigate' }), false);
  assert.equal(responds('https://other.test/main-ABCD1234.js'), false);
});

test('fetch handler answers same-origin navigations and hashed assets', () => {
  assert.equal(responds('https://x.test/month', { mode: 'navigate' }), true);
  // the build writes chunk hashes in mixed case, with - and _
  for (const name of ['main-ABCD1234.js', 'chunk-KApA1884.js', 'chunk-BC_Fu-Ah.js', 'styles-ABCD1234.css', 'media/mono-ABCD1234.woff2']) assert.equal(responds(`https://x.test/${name}`), true, name);
  assert.equal(responds('https://x.test/icons/icon-192.png'), false);
});

test('service worker keeps push and notificationclick handlers', () => {
  const types = [];
  const self = { location: { origin: 'https://x.test' }, addEventListener: (type) => types.push(type) };
  new Function('self', 'caches', 'fetch', 'Response', src)(self, {}, () => {}, {});
  assert.deepEqual(types, ['push', 'notificationclick', 'install', 'activate', 'fetch']);
});

test('notificationclick navigates the open window to the notification url', async () => {
  const listeners = {};
  const calls = [];
  const client = { navigate: async (url) => { calls.push(url); return client; }, focus: async () => { calls.push('focus'); } };
  const self = { location: { origin: 'https://x.test' }, addEventListener: (type, fn) => { listeners[type] = fn; }, clients: { matchAll: async () => [client] } };
  new Function('self', 'caches', 'fetch', 'Response', src)(self, {}, () => {}, {});
  let promise;
  listeners.notificationclick({ notification: { close() {}, data: { url: '/habits' } }, waitUntil(p) { promise = p; } });
  await promise;
  assert.deepEqual(calls, ['/habits', 'focus']);
});

test('asset cache keeps javascript and css only, never the SPA html fallback', async () => {
  const cached = [];
  const cache = { match: async () => undefined, put: async (req) => { cached.push(req.url); }, keys: async () => [], delete: async () => {} };
  const reply = (type) => ({ ok: true, type: 'basic', headers: new Headers({ 'content-type': type }), clone() { return this; } });
  const fetchFor = (type) => async () => reply(type);
  const run = async (type, url) => {
    cached.length = 0;
    let promise;
    const self = { location: { origin: 'https://x.test' }, addEventListener: (t, fn) => { if (t === 'fetch') promise = fn; } };
    new Function('self', 'caches', 'fetch', 'Response', src)(self, { open: async () => cache }, fetchFor(type), {});
    let p;
    promise({ request: { url, method: 'GET', mode: 'cors' }, respondWith(x) { p = x; } });
    await p;
    return cached.slice();
  };
  assert.deepEqual(await run('text/html; charset=utf-8', 'https://x.test/inbox-ABCD1234.js'), []);
  assert.deepEqual(await run('text/javascript', 'https://x.test/main-ABCD1234.js'), ['https://x.test/main-ABCD1234.js']);
  assert.deepEqual(await run('text/css', 'https://x.test/styles-ABCD1234.css'), ['https://x.test/styles-ABCD1234.css']);
});

test('a payment question shows its groups as buttons, and a tap saves that group', async () => {
  const listeners = {};
  const shown = [];
  const calls = [];
  const opened = [];
  let ok = true;
  const client = { navigate: async (url) => { opened.push(url); return client; }, focus: async () => {} };
  const self = {
    location: { origin: 'https://x.test' }, addEventListener: (type, fn) => { listeners[type] = fn; }, clients: { matchAll: async () => [client] },
    registration: { showNotification: async (title, options) => { shown.push({ title, ...options }); } },
  };
  const fetch = async (url, init) => { calls.push([url, init]); return { ok }; };
  new Function('self', 'caches', 'fetch', 'Response', src)(self, {}, fetch, {});
  let promise;
  const ask = { id: 7, at: '2026-07-10T06:00:00Z', groups: ['Fun', 'Pets'] };
  listeners.push({ data: { json: () => ({ title: 'What was this?', body: 'x', tag: 'ask-7', url: '/inbox', ask }) }, waitUntil(p) { promise = p; } });
  await promise;
  assert.deepEqual(shown[0].actions, [{ action: 'group-0', title: 'Fun' }, { action: 'group-1', title: 'Pets' }]);
  const tap = async (action) => {
    listeners.notificationclick({ action, notification: { close() {}, data: shown[0].data }, waitUntil(p) { promise = p; } });
    await promise;
  };
  await tap('group-1');
  assert.equal(calls[0][0], '/api/records/bulk-group');
  assert.deepEqual(JSON.parse(calls[0][1].body), { ids: [7], at: '2026-07-10T06:00:00Z', group: 'Pets' });
  assert.equal(calls[0][1].headers['x-demo'], '0');
  assert.deepEqual(opened, []);
  ok = false; // signed out: the app opens instead of losing the answer silently
  await tap('group-0');
  assert.deepEqual(opened, ['/inbox']);
  await tap('');
  assert.equal(calls.length, 2);
});

test('a slow network starts the app from the saved shell, and the late answer is still saved', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = {};
  const saved = [];
  let arrive;
  const self = { location: { origin: 'https://x.test' }, addEventListener: (type, fn) => { listeners[type] = fn; } };
  const open = async (shell) => {
    const cache = { match: async () => shell, put: async (_, r) => { saved.push(r); } };
    const fetch = () => new Promise((ok) => { arrive = ok; });
    new Function('self', 'caches', 'fetch', 'Response', 'setTimeout', src)(self, { open: async () => cache }, fetch, { error: () => 'error' }, setTimeout);
    let answer, kept;
    listeners.fetch({ request: { url: 'https://x.test/month', method: 'GET', mode: 'navigate' }, respondWith(p) { answer = p; }, waitUntil(p) { kept = p; } });
    await new Promise((ok) => setImmediate(ok));
    t.mock.timers.tick(3000);
    return { answer, kept };
  };
  const page = { ok: true, type: 'basic', redirected: false, clone: () => 'copy' };

  const slow = await open('shell');
  assert.equal(await slow.answer, 'shell');
  arrive(page);
  await slow.kept;
  assert.deepEqual(saved, ['copy']);

  // nothing saved yet: wait for the network however long it takes
  const first = await open(undefined);
  arrive(page);
  assert.equal(await first.answer, page);
});
