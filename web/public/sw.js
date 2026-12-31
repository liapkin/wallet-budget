self.addEventListener('push', (e) => {
  const { title, body, tag, url, habit, ask } = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(title ?? 'Reminder', {
    body, tag, data: { url: url ?? '/habits', habit, ask },
    ...(habit && { actions: [{ action: 'done', title: 'Done' }] }),
    ...(ask && { actions: ask.groups.map((g, i) => ({ action: `group-${i}`, title: g })) }),
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { url = '/habits', habit, ask } = e.notification.data ?? {};
  const show = () =>
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => 'focus' in c);
      if (!open) return self.clients.openWindow(url);
      // navigate rejects for clients this worker does not control; focusing is still better than nothing
      return open.navigate(url).then((c) => (c ?? open).focus(), () => open.focus());
    });
  const group = ask?.groups[/^group-(\d)$/.exec(e.action ?? '')?.[1]];
  if (group) {
    const answer = fetch('/api/records/bulk-group', {
      method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', 'x-demo': '0' }, body: JSON.stringify({ ids: [ask.id], at: ask.at, group }),
    });
    return e.waitUntil(answer.then((r) => r.ok || show(), show));
  }
  if (e.action !== 'done' || !habit) return e.waitUntil(show());
  // x-demo: the demo cookie must not send this to the demo data; an expired login answers with a redirect
  const done = fetch(`/api/habits/${habit.day}/${encodeURIComponent(habit.id)}`, { method: 'PUT', redirect: 'manual', headers: { 'x-demo': '0' } });
  e.waitUntil(done.then((r) => r.ok || show(), show));
});

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const HASHED_ASSET = /-[\w-]{8}\.(js|css|woff2)$/;
const PASS_THROUGH = ['/api/', '/cdn-cgi/', '/__cloud/'];

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (PASS_THROUGH.some((p) => url.pathname.startsWith(p))) return;
  if (request.mode === 'navigate') e.respondWith(navigate(request));
  else if (HASHED_ASSET.test(url.pathname)) e.respondWith(asset(request));
});

const SLOW_MS = 3000;

/** The page from the network; the saved one when there is no network, or it takes too long. */
async function navigate(request) {
  const cache = await caches.open('shell-v1');
  const saved = await cache.match('/');
  let late = false;
  const fresh = fetch(request).then(async (r) => {
    // a page that came too late is not saved: its scripts were never loaded, so it could not start offline
    if (!late && r.ok && r.type === 'basic' && !r.redirected) await cache.put('/', r.clone());
    return r;
  });
  if (!saved) return fresh.catch(() => Response.error());
  const slow = new Promise((done) => setTimeout(() => { late = true; done(saved); }, SLOW_MS));
  return Promise.race([fresh.catch(() => saved), slow]);
}

async function asset(request) {
  const cache = await caches.open('assets-v1');
  const hit = await cache.match(request);
  if (hit) return hit;
  const r = await fetch(request);
  // the SPA fallback answers missing chunks with index.html at 200; never cache that
  const type = r.headers.get('content-type') ?? '';
  if (r.ok && r.type === 'basic' && /javascript|text\/css|font\/woff2/.test(type)) {
    await cache.put(request, r.clone());
    const keys = await cache.keys();
    // ponytail: crude cap, old deploy chunks age out
    for (const k of keys.slice(0, Math.max(0, keys.length - 60))) await cache.delete(k);
  }
  return r;
}
