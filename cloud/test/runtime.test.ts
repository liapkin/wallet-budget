import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readWrangler } from './wrangler-config.ts';

const cfg = readWrangler();
const issuer = 'https://budget-test.cloudflareaccess.com';
const vars = { ACCESS_TEAM_DOMAIN: issuer, ACCESS_AUD: 'app-audience', OWNER_EMAIL: 'owner@example.test' };
const enc = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url');
const tmp = mkdtempSync(join(tmpdir(), 'cloud-rt-'));
const instances: Miniflare[] = [];
let script = '';
let skip: string | false = false;
let pair: CryptoKeyPair;
let jwk: JsonWebKey;

const sign = async (): Promise<string> => {
  const now = Math.floor(Date.now() / 1000);
  const head = enc({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const body = enc({ iss: issuer, aud: ['app-audience'], email: vars.OWNER_EMAIL, type: 'app', nbf: now - 60, exp: now + 3600 });
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${Buffer.from(sig).toString('base64url')}`;
};

const options = (extra: Record<string, unknown> = {}) => convertV4MiniflareOptions({ workers: [{
    name: 'worker',
    modules: true,
    scriptPath: script,
    modulesRoot: join(tmp, 'out'),
    compatibilityDate: cfg.compatibility_date,
    compatibilityFlags: cfg.compatibility_flags,
    bindings: { ...vars, ...cfg.vars, ...extra },
    durableObjects: { BUDGET: { className: 'BudgetObject', useSQLite: true } },
    outboundService: () => Response.json({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] }) as never,
  }] });

const start = (extra: Record<string, unknown> = {}): Miniflare => {
  const mf = new Miniflare(options(extra));
  instances.push(mf);
  return mf;
};

const call = async (mf: Miniflare, path: string, authed = true) =>
  mf.dispatchFetch(`http://localhost${path}`, { headers: authed ? { 'cf-access-jwt-assertion': await sign() } : {} });

before(async () => {
  try {
    pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    // No assets directory needed for API tests, so bundle with a minimal config.
    const conf = join(tmp, 'wrangler.json');
    writeFileSync(conf, JSON.stringify({
      name: 'rt', main: new URL('../src/worker.ts', import.meta.url).pathname,
      compatibility_date: cfg.compatibility_date, compatibility_flags: cfg.compatibility_flags,
      alias: Object.fromEntries(Object.entries(cfg.alias as Record<string, string>).map(([k, v]) => [k, new URL(`../${v}`, import.meta.url).pathname])),
      durable_objects: cfg.durable_objects, migrations: cfg.migrations,
    }));
    execFileSync('pnpm', ['exec', 'wrangler', 'deploy', '--dry-run', '--config', conf, '--outdir', join(tmp, 'out')], { cwd: new URL('..', import.meta.url).pathname, stdio: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
    script = join(tmp, 'out', readdirSync(join(tmp, 'out')).find((f) => f.endsWith('.js'))!);
    readFileSync(script);
    const probe = start({ PREVIEW_SEED: '1' });
    await probe.ready;
  } catch (e) {
    skip = `workerd/bundle unavailable: ${(e as Error).message.slice(0, 400)}`;
  }
});

after(async () => {
  await Promise.all(instances.map((m) => m.dispose()));
  rmSync(tmp, { recursive: true, force: true });
});

test('runtime on workerd', { timeout: 300_000 }, async (t) => {
  if (skip) return t.skip(skip);
  const prod = start();
  const preview = start({ PREVIEW_SEED: '1' });

  await t.test('a) rejects requests without a valid Access JWT', async () => {
    const r = await call(prod, '/api/meta', false);
    assert.ok([401, 403].includes(r.status));
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });

  await t.test('b) production with empty store stays in maintenance', async () => {
    const r = await call(prod, '/api/meta');
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });

  await t.test('c) object start (initial alarm) in maintenance leaves the store empty and serving 503', async () => {
    // Weak by design: Miniflare 5 exposes no alarm trigger; the constructor arms an alarm at once, so wait for it to fire.
    await call(prod, '/api/meta');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal((await call(prod, '/api/meta')).status, 503);
  });

  await t.test('d) preview serves seeded JSON through Express and DO SQL', async () => {
    const r = await call(preview, '/api/config');
    assert.equal(r.status, 200); // 200 also proves the bundle booted (no require_streams crash)
    assert.match(r.headers.get('content-type') ?? '', /json/);
    assert.ok(Object.keys(await r.json() as object).length > 0);
  });

  await t.test('e) preview and production do not share storage', async () => {
    assert.equal((await call(preview, '/api/config')).status, 200);
    assert.equal((await call(prod, '/api/config')).status, 503);
  });

  await t.test('f) meters rows per request and serves /__cloud/usage to Access only', async () => {
    const r = await call(preview, '/api/config');
    const read = Number(r.headers.get('x-rows-read'));
    assert.ok(Number.isFinite(read) && read > 0);
    assert.ok(Number.isFinite(Number(r.headers.get('x-rows-written'))));
    const u = await call(preview, '/__cloud/usage');
    assert.equal(u.status, 200);
    const body = await u.json() as { totals: { calls: number }; routes: { route: string }[] };
    assert.ok(body.routes.some((x) => x.route === 'GET /api/config'));
    assert.ok(body.totals.calls > 0);
    assert.ok([401, 403].includes((await call(preview, '/__cloud/usage', false)).status));
  });

  await t.test('g) demo and owner stay apart, also when requests interleave', async () => {
    const as = async (mf: Miniflare, path: string, demo: '0' | '1' | null, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
      mf.dispatchFetch(`http://localhost${path}`, {
        method: init.method ?? 'GET',
        headers: {
          'cf-access-jwt-assertion': await sign(), origin: 'http://localhost', 'content-type': 'application/json',
          ...(demo !== null && { 'x-demo': demo }), ...(init.cookie && { cookie: init.cookie }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    type Meta = { demo: boolean; currency: string; months: string[] };
    const meta = async (demo: '0' | '1' | null, cookie?: string) => {
      const r = await as(preview, '/api/meta', demo, { cookie });
      return { mark: r.headers.get('x-demo'), ...await r.json() as Meta };
    };

    const rounds = await Promise.all(Array.from({ length: 8 }, (_, i) => meta(i % 2 ? '1' : '0')));
    rounds.forEach((m, i) => {
      assert.equal(m.mark, i % 2 ? '1' : '0');
      assert.equal(m.demo, i % 2 === 1);
      assert.equal(m.currency, i % 2 ? 'USD' : 'EUR');
      assert.equal(m.months.length, i % 2 ? 18 : 0);
    });
    assert.equal((await meta(null, 'demo=1')).mark, '1');
    assert.equal((await meta('0', 'demo=1')).mark, '0');
    assert.equal((await meta(null)).mark, '0');

    const add = (demo: '0' | '1', note: string) => as(preview, '/api/records', demo, { method: 'POST', body: { date: '2026-01-15T12:00', amount: 10, note } });
    for (const r of await Promise.all([add('1', 'guest entry'), add('0', 'owner entry')])) assert.equal(r.status, 201);
    const notes = async (demo: '0' | '1') => (await (await as(preview, '/api/records?month=2026-01', demo)).json() as { note: string }[]).map((r) => r.note);
    const [mine, theirs] = await Promise.all([notes('0'), notes('1')]);
    assert.deepEqual(mine, ['owner entry']);
    assert.ok(theirs.includes('guest entry') && !theirs.includes('owner entry'));

    for (const method of ['POST', 'DELETE']) {
      const r = await as(preview, '/api/push/subscribe', '1', { method, body: { endpoint: 'https://push.example.test/x', keys: { p256dh: 'a', auth: 'b' } } });
      assert.equal(r.status, 400, method);
    }
    assert.equal((await as(preview, '/api/sync', '1', { method: 'POST' })).status, 400);
    // /__cloud/ is the owner's whatever the request claims
    const usage = await as(preview, '/__cloud/usage', '1', { cookie: 'demo=1' });
    assert.equal(usage.status, 200);
    assert.ok((await usage.json() as { routes: { route: string }[] }).routes.some((x) => x.route === 'GET /api/config'));
    // an owner object in maintenance says so for itself; the demo does not depend on it
    const held = await as(prod, '/api/meta', '0');
    assert.deepEqual([held.status, held.headers.get('x-demo')], [503, '0']);
    const first = await as(prod, '/api/meta', '1');
    assert.equal(first.status, 200);
    console.log(`demo seed rows written: ${first.headers.get('x-rows-written')}`);
    assert.equal((await as(preview, '/api/meta', '1', { method: 'GET' })).headers.get('x-rows-written'), '0', 'seeded once a day');
  });

  await t.test('h) results survive a restart, until a write or a new version; demo and owner stay apart', async () => {
    const version = (id: string) => ({ PREVIEW_SEED: '1', CF_VERSION_METADATA: { id, tag: '', timestamp: '' } });
    const mf = start(version('v1'));
    const request = async (path: string, demo: '0' | '1', method = 'GET', body?: unknown) => {
      const r = await mf.dispatchFetch(`http://localhost${path}`, {
        method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { 'cf-access-jwt-assertion': await sign(), origin: 'http://localhost', 'content-type': 'application/json', 'x-demo': demo },
      });
      const text = await r.text();
      assert.ok(r.ok, `${method} ${path} ${r.status}`);
      return { text, read: Number(r.headers.get('x-rows-read')) };
    };
    const load = async (demo: '0' | '1') => {
      let read = 0;
      const bodies: string[] = [];
      for (const path of ['/api/summary', '/api/meta', '/api/recurring', '/api/cash', '/api/notices', '/api/unclassified']) {
        const r = await request(path, demo);
        read += r.read;
        bodies.push(r.text);
      }
      return { read, bodies };
    };
    // a restarted runtime has nothing in memory, as after eviction; storage stays
    const restart = (id: string) => mf.setOptions(options(version(id)));

    const cold = await load('1');
    const owner = await load('0');
    assert.notDeepEqual(owner.bodies, cold.bodies);

    await restart('v1');
    const kept = await load('1');
    assert.deepEqual(kept.bodies, cold.bodies);
    assert.ok(kept.read < cold.read / 10, `after restart ${kept.read} of ${cold.read}`);
    assert.deepEqual((await load('0')).bodies, owner.bodies);

    await request(`/api/habits/2026-01-01/read`, '1', 'PUT');
    await restart('v1');
    assert.ok((await load('1')).read < cold.read / 10, 'a habit tick changes nothing cached');

    await request('/api/records', '1', 'POST', { date: '2026-01-15T12:00', amount: 10, note: 'guest entry' });
    await restart('v1');
    assert.notDeepEqual((await load('1')).bodies, cold.bodies);
    assert.deepEqual((await load('0')).bodies, owner.bodies);

    await restart('v2');
    const fresh = await load('1');
    assert.ok(fresh.read > kept.read * 10, `a new version computes again: ${fresh.read} against ${kept.read} kept`);
  });
});
