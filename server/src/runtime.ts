import { AsyncLocalStorage } from 'node:async_hooks';
import type { SyncJob } from '../../shared/src/sync-job.ts';

export type RunResult = { changes: number | bigint; lastInsertRowid: number | bigint };

export interface Statement {
  get(...params: any[]): any;
  all(...params: any[]): any[];
  run(...params: any[]): RunResult;
}

export interface Database {
  prepare(sql: string): Statement;
  exec(sql: string): void;
  transaction<T>(fn: () => T): T;
  close?(): void;
}

export interface SyncController {
  start(): Promise<SyncJob> | SyncJob;
  status(): SyncJob;
}

export type Runtime = {
  db: Database;
  env: Record<string, string | undefined>;
  sync?: SyncController;
  /** Set by a hosted runtime to keep some results across eviction. A new value drops what was kept. */
  cacheVersion?: string;
};

const storage = new AsyncLocalStorage<Runtime>();

export const currentRuntime = (): Runtime | undefined => storage.getStore();
export const runtimeEnv = (): Record<string, string | undefined> => currentRuntime()?.env ?? process.env;

const LOCAL_DATABASE = {};
/** Module-level state, one copy per database: two Durable Objects can share one isolate. */
export function perDatabase<T extends object>(make: () => T): () => T {
  const states = new WeakMap<object, T>();
  return () => {
    const key = currentRuntime()?.db ?? LOCAL_DATABASE;
    let state = states.get(key);
    if (!state) states.set(key, (state = make()));
    return state;
  };
}

export function withRuntime<T>(runtime: Runtime, fn: () => T): T {
  return storage.run(runtime, fn);
}

