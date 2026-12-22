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
  fetchHandler()({ request: { url, method, mode }, respondWith(p) { promise = p; } });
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
  assert.equal(responds('https://x.test/main-ABCD1234.js'), true);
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
