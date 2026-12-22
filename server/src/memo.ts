// Read cache for hot queries. Any DB write (see db.ts) bumps the version and drops everything.
// Cached values are shared between callers: treat them as immutable.
import { perDatabase } from './runtime.ts';

const MAX = 64;
const current = perDatabase(() => ({ cache: new Map<string, unknown>(), version: 0 }));

export const bumpVersion = (): void => {
  const state = current();
  state.version++;
  state.cache.clear();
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
