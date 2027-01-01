import { createServer } from 'node:http';
import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import seed from '../../config/seed-config.example.json' with { type: 'json' };
import { seedToConfig } from '../../shared/src/seed.ts';
import { initializeSchema } from '../../server/src/db.ts';
import { app, questionFacts } from '../../server/src/main.ts';
import { seedDemo } from '../../server/src/demo-data.ts';
import { beginSync, localSyncController, runSyncStep } from '../../server/src/sync.ts';
import { withRuntime, type Runtime, type SyncController } from '../../server/src/runtime.ts';
import type { SyncJob } from '../../shared/src/sync-job.ts';
import { accessToken, verifyAccessJwt, type AccessSettings } from './access.ts';
import { objectName } from './demo.ts';
import { DurableDatabase, type DurableStorage } from './database.ts';
import { MigrationStore } from './migration.ts';
import { routeKey, UsageMeter } from './meter.ts';
import { nextReminderAt } from '../../shared/src/habits.ts';
import { nextWeeklyAt } from '../../shared/src/weekly.ts';
import type { Config } from '../../shared/src/types.ts';
import { transcribe, type Ai } from './voice.ts';
import { athensDay } from '../../shared/src/month.ts';
import { dailyFacts, limitFacts, weeklyFacts } from '../../server/src/outlook.ts';
import { canRunSync, nextAlarmAt, sendDaily, sendLimits, sendQuestions, sendReminders, sendWeekly, SYNC_INTERVAL_MS } from './schedule.ts';

const BLOCKED_RETRY_MS = 300_000;

const EXPRESS_PORT = 31_415;
const expressServer = createServer(app);
expressServer.listen(EXPRESS_PORT);

interface Env extends AccessSettings {
  BUDGET: DurableObjectNamespace<BudgetObject>;
  ASSETS: Fetcher;
  HOSTED: string;
  MIGRATION_ENABLED: string;
  PREVIEW_SEED?: string;
  RECOVERY_ENABLED?: string;
  WALLET_API_TOKEN?: string;
  COINMARKETCAP_API_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  CF_VERSION_METADATA?: { id: string };
  AI?: Ai;
}

const runtimeEnv = (env: Env): Record<string, string | undefined> => ({
  HOSTED: env.HOSTED,
  MIGRATION_ENABLED: env.MIGRATION_ENABLED,
  WALLET_API_TOKEN: env.WALLET_API_TOKEN,
  COINMARKETCAP_API_KEY: env.COINMARKETCAP_API_KEY,
  VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
  VOICE: env.AI && '1',
});

const accessRequired = (): Response => new Response(JSON.stringify({ error: 'Access required', code: 'ACCESS_REQUIRED' }), {
  status: 401,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});
const forbidden = (): Response => new Response('Forbidden', { status: 403, headers: { 'cache-control': 'no-store' } });
const unsafe = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

class CloudSyncController implements SyncController {
  private readonly setAlarm: (time: number) => Promise<void>;
  private stepping = false;

  constructor(setAlarm: (time: number) => Promise<void>) {
    this.setAlarm = setAlarm;
  }

  async start(): Promise<SyncJob> {
    const job = beginSync();
    if (job.status === 'running') await this.setAlarm(Date.now());
    return job;
  }

  status(): SyncJob {
    return localSyncController.status();
  }

  async step(): Promise<void> {
    if (this.stepping) return;
    this.stepping = true;
    try {
      await this.setAlarm(nextAlarmAt(await runSyncStep({ maxRequests: 20 }), Date.now()));
    } catch (e) {
      // an unexpected throw must not end the hourly schedule; surface the error after re-arming
      await this.setAlarm(Date.now() + SYNC_INTERVAL_MS);
      throw e;
    } finally {
      this.stepping = false;
    }
  }
}

export class BudgetObject extends DurableObject<Env> {
  private readonly db: DurableDatabase;
  private readonly migration: MigrationStore;
  private readonly runtime: Runtime;
  private readonly sync: CloudSyncController;
  private readonly recovery: DurableObjectStorage;
  private readonly usage = new UsageMeter();
  /** Known from the object's own id, never from a request. */
  private readonly demo: boolean;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = new DurableDatabase(ctx.storage as unknown as DurableStorage);
    this.migration = new MigrationStore(this.db);
    this.recovery = ctx.storage;
    this.sync = new CloudSyncController((time) => this.arm(time));
    this.demo = ctx.id.equals(env.BUDGET.idFromName('demo'));
    // migration and recovery write around the invalidating proxy, so nothing is kept while either is on
    const maintenance = env.MIGRATION_ENABLED === '1' || env.RECOVERY_ENABLED === '1';
    const cacheVersion = maintenance ? undefined : env.CF_VERSION_METADATA?.id;
    // the demo gets no credentials and no sync controller, so nothing in it can reach outside or arm an alarm
    this.runtime = this.demo
      ? { db: this.db, env: { HOSTED: env.HOSTED, DEMO: '1' }, cacheVersion }
      : { db: this.db, env: runtimeEnv(env), sync: this.sync, cacheVersion };
    ctx.blockConcurrencyWhile(async () => {
      const initial = !this.demo && env.PREVIEW_SEED === '1' ? seedToConfig(seed as Parameters<typeof seedToConfig>[0]) : undefined;
      initializeSchema(this.db, initial);
      if (maintenance) this.db.exec('DELETE FROM read_cache');
      if (this.demo) return;
      if (env.PREVIEW_SEED === '1') this.migration.markReady();
      if ((await ctx.storage.getAlarm()) === null) await this.arm(Date.now());
    });
  }

  private config(): Partial<Config> {
    const row = this.db.prepare('SELECT json FROM config').get() as { json: string } | undefined;
    return row ? JSON.parse(row.json) : {};
  }

  private syncDue(): number {
    return this.ctx.storage.kv.get<number>('sync_due_at') ?? 0;
  }

  /** One DO alarm serves all: the sync schedule (kept in DO kv as sync_due_at), the next habit reminder and the weekly summary. */
  private async arm(syncDue: number): Promise<void> {
    this.ctx.storage.kv.put('sync_due_at', syncDue); // not in SQL: the migration needs sync_state empty
    const push = this.env.VAPID_PRIVATE_KEY && this.env.VAPID_PUBLIC_KEY ? this.config() : undefined;
    const nowIso = new Date().toISOString();
    const reminder = push && nextReminderAt(push.habits ?? [], nowIso);
    const weekly = push && push.weeklySummary !== false ? nextWeeklyAt(nowIso) : undefined;
    await this.ctx.storage.setAlarm(Math.min(syncDue, reminder ?? Infinity, weekly ?? Infinity));
  }

  private async recoveryRequest(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
    if (request.method === 'GET' && path === '/__cloud/recovery/bookmark') {
      return new Response(JSON.stringify({ bookmark: await this.recovery.getCurrentBookmark() }), { headers });
    }
    if (request.method === 'POST' && path === '/__cloud/recovery/restore') {
      const body = await request.json() as { timestamp?: unknown; confirm?: unknown };
      if (body.confirm !== 'RESTORE' || typeof body.timestamp !== 'string') return new Response(JSON.stringify({ error: 'confirmation and ISO timestamp required' }), { status: 400, headers });
      const timestamp = new Date(body.timestamp);
      if (!Number.isFinite(timestamp.getTime()) || timestamp.getTime() > Date.now()) return new Response(JSON.stringify({ error: 'invalid recovery timestamp' }), { status: 400, headers });
      const bookmark = await this.recovery.getBookmarkForTime(timestamp);
      await this.recovery.onNextSessionRestoreBookmark(bookmark);
      return new Response(JSON.stringify({ scheduled: true, bookmark }), { status: 202, headers });
    }
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers });
  }

  private async demoRequest(request: Request, path: string): Promise<Response> {
    if (!path.startsWith('/api/')) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    return this.api(request, path, () => this.freshDemo());
  }

  /** Demo data is rebuilt on the first request of each Athens day. */
  private async freshDemo(): Promise<void> {
    const day = athensDay();
    const stale = () => this.ctx.storage.kv.get<string>('demo_day') !== day;
    if (!stale()) return;
    await this.ctx.blockConcurrencyWhile(async () => {
      if (!stale()) return;
      withRuntime(this.runtime, () => seedDemo(seed as Parameters<typeof seedDemo>[0]));
      this.ctx.storage.kv.put('demo_day', day);
    });
  }

  /** Runs one request through Express, metering the rows it reads and writes. */
  private async api(request: Request, path: string, prepare?: () => Promise<void>): Promise<Response> {
    const { result, meter } = await this.usage.track(routeKey(request.method, path), async () => {
      await prepare?.();
      return withRuntime(this.runtime, () => handleAsNodeRequest(EXPRESS_PORT, request));
    });
    const response = new Response(result.body, result);
    response.headers.set('x-rows-read', String(meter.rowsRead));
    response.headers.set('x-rows-written', String(meter.rowsWritten));
    return response;
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const response = await (this.demo ? this.demoRequest(request, path) : this.ownerRequest(request, path));
    if (!path.startsWith('/api/')) return response;
    // the page checks this against its own mode and drops an answer from the wrong database
    const marked = new Response(response.body, response);
    marked.headers.set('x-demo', this.demo ? '1' : '0');
    return marked;
  }

  private async ownerRequest(request: Request, path: string): Promise<Response> {
    if (this.env.RECOVERY_ENABLED === '1') {
      if (path.startsWith('/__cloud/recovery/')) return this.recoveryRequest(request);
      if (path === '/__cloud/export') return this.migration.handle(request);
      return new Response('Maintenance', { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '60' } });
    }
    if (this.env.MIGRATION_ENABLED === '1') {
      if (path.startsWith('/__cloud/migration/') || path === '/__cloud/export') {
        const response = await this.migration.handle(request);
        if (response.ok && path === '/__cloud/migration/finalize') await this.arm(Date.now());
        return response;
      }
      return new Response('Maintenance', { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '60' } });
    }
    if (request.method === 'GET' && path === '/__cloud/usage') {
      return new Response(JSON.stringify(this.usage.report()), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (path.startsWith('/__cloud/')) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    if (!this.migration.ready()) return new Response('Maintenance', { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '60' } });
    if (!path.startsWith('/api/')) return withRuntime(this.runtime, () => handleAsNodeRequest(EXPRESS_PORT, request));
    const response = await this.api(request, path);
    if (request.method === 'PUT' && path === '/api/config' && response.ok) await this.arm(this.syncDue()); // habit times or the weekly summary may have changed
    return response;
  }

  async alarm(): Promise<void> {
    if (this.demo) return;
    const flags = { ready: this.migration.ready(), migrationEnabled: this.env.MIGRATION_ENABLED === '1', recoveryEnabled: this.env.RECOVERY_ENABLED === '1' };
    if (!canRunSync(flags)) {
      await this.arm(Date.now() + BLOCKED_RETRY_MS);
      return;
    }
    const now = Date.now();
    const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, OWNER_EMAIL } = this.env;
    const keys = publicKey && privateKey ? { publicKey, privateKey, subject: `mailto:${OWNER_EMAIL ?? 'owner@example.invalid'}` } : undefined;
    await this.usage.track('alarm:checks', async () => {
      try {
        await sendReminders(this.db, this.config().habits ?? [], keys, now);
      } catch (e) {
        console.error('reminders failed:', (e as Error).message); // must not end the sync schedule
      }
      try {
        await withRuntime(this.runtime, () => sendWeekly(this.db, weeklyFacts, this.config().weeklySummary !== false, keys, now));
      } catch (e) {
        console.error('weekly summary failed:', (e as Error).message);
      }
      try {
        await withRuntime(this.runtime, () => sendLimits(this.db, limitFacts, this.config().limitAlerts !== false, keys));
      } catch (e) {
        console.error('limit alert failed:', (e as Error).name); // the message could carry record data
      }
      try {
        const { billReminders, paydayAlert } = this.config();
        await withRuntime(this.runtime, () => sendDaily(this.db, dailyFacts, { bills: billReminders !== false, payday: paydayAlert !== false }, keys, now));
      } catch (e) {
        console.error('daily alerts failed:', (e as Error).name);
      }
      try {
        await withRuntime(this.runtime, () => sendQuestions(this.db, questionFacts, this.config().askOnPhone === true, keys, now));
      } catch (e) {
        console.error('questions failed:', (e as Error).name); // the message could carry record data
      }
    });
    if (now < this.syncDue()) return this.arm(this.syncDue());
    await this.usage.track('alarm:sync', () => withRuntime(this.runtime, () => this.sync.step()));
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      await verifyAccessJwt(accessToken(request), env);
    } catch {
      return accessRequired();
    }

    const url = new URL(request.url);
    if (unsafe.has(request.method)) {
      const origin = request.headers.get('origin');
      if (origin !== url.origin) return forbidden();
    }

    // here, not in the object: the sound never gets near the database; the demo has no voice
    if (url.pathname === '/api/transcribe' && request.method === 'POST' && env.AI && objectName(request.headers) === 'owner') return transcribe(request, env.AI);

    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__cloud/')) {
      const id = env.BUDGET.idFromName(url.pathname.startsWith('/__cloud/') ? 'owner' : objectName(request.headers));
      const response = await env.BUDGET.get(id).fetch(request);
      const headers = new Headers(response.headers);
      headers.set('cache-control', 'no-store');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
