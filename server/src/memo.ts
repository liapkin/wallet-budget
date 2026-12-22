// Read cache for hot queries. Any DB write that changes something (see db.ts) bumps the version and drops everything.
// Cached values are shared between callers: treat them as immutable.
import { currentRuntime, perDatabase, type Runtime } from './runtime.ts';

const MAX = 64;
const MAX_JSON = 500_000;
const VERSION = '@version';
const current = perDatabase(() => ({
  cache: new Map<string, unknown>(),
  version: 0,
  rows: true, // read_cache may hold results; unknown after a cold start
  checked: false, // read_cache was written by this code version
  stale: false, // clearing read_cache failed, so it must not be read
}));

export const bumpVersion = (rolledBack = false): void => {
  const state = current();
  state.version++;
  state.cache.clear();
  // a rollback also restores rows deleted inside the transaction
  if (rolledBack) state.rows = true;
  const runtime = currentRuntime();
  if (!runtime?.cacheVersion || !state.rows) return;
  try {
    runtime.db.prepare('DELETE FROM read_cache WHERE key<>?').run(VERSION);
    state.rows = state.stale = false;
  } catch {
    state.stale = true;
    console.error('read cache: clear failed');
  }
};

export function memo<T>(key: string, compute: () => T): T {
  const state = current();
  const { cache } = state;
  if (cache.has(key)) {
    const hit = cache.get(key) as T;
    cache.delete(key); // refresh recency
    cache.set(key, hit);
    return hit;
  }
  const v = state.version;
  const value = compute();
  if (v !== state.version) return value; // a write happened while computing
  if (cache.size >= MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

/** memo that also survives eviction of a hosted object. Only for small plain JSON; the key must cover every input but the data. */
export function stored<T>(key: string, compute: () => T): T {
  const runtime = currentRuntime();
  return memo(key, runtime?.cacheVersion ? () => persisted(runtime, key, compute) : compute);
}

// runtime.db is the raw database: cache writes must not count as data writes
function persisted<T>({ db, cacheVersion }: Runtime, key: string, compute: () => T): T {
  const state = current();
  const read = (k: string): string | undefined => (db.prepare('SELECT json FROM read_cache WHERE key=?').get(k) as { json: string } | undefined)?.json;
  const write = (k: string, json: string): void => void db.prepare('INSERT OR REPLACE INTO read_cache (key, json) VALUES (?, ?)').run(k, json);
  try {
    if (!state.checked) {
      // results saved by other code may have another shape or other rules
      if (read(VERSION) !== cacheVersion) {
        db.prepare('DELETE FROM read_cache').run();
        write(VERSION, cacheVersion!);
      }
      state.checked = true;
    }
    const hit = state.stale ? undefined : read(key);
    if (hit !== undefined) return JSON.parse(hit) as T;
  } catch {
    console.error('read cache: read failed');
    return compute();
  }
  const v = state.version;
  const value = compute();
  const json = JSON.stringify(value);
  if (v !== state.version || state.stale || json.length > MAX_JSON) return value;
  try {
    write(key, json);
    state.rows = true;
  } catch {
    console.error('read cache: write failed');
  }
  return value;
}
