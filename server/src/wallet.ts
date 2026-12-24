import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { requireWalletCurrency } from './db.ts';
import { currentRuntime, runtimeEnv } from './runtime.ts';

let fileEnv: Record<string, string | undefined> | undefined;
const localFileEnv = (): Record<string, string | undefined> => {
  if (fileEnv) return fileEnv;
  fileEnv = {};
  const envFile = join(import.meta.dirname, '..', '..', '.env');
  if (runtimeEnv().DEMO === '1' || !existsSync(envFile)) return fileEnv;
  fileEnv = parseEnv(readFileSync(envFile, 'utf8'));
  return fileEnv!;
};
export const secret = (name: string): string | undefined =>
  runtimeEnv()[name] ?? (currentRuntime() ? undefined : localFileEnv()[name]);

type Params = Record<string, string | number | string[]>;

const BASE = 'https://rest.budgetbakers.com/wallet';

export class RetryAfterError extends Error {
  readonly retryAt: string;
  constructor(retryAt: string) {
    super('Wallet GET rate limited');
    this.retryAt = retryAt;
  }
}

/** A GET that may work a minute later: the connection dropped or Wallet answered 5xx. */
export class TransientError extends Error {}

// GET for sync; POST only for user-confirmed record creation and the automatic Cash side of a recent ATM withdrawal; DELETE only for records this app created. Errors carry status, path and the API's short error code, never headers or bodies.
async function call<T>(method: 'GET' | 'POST' | 'DELETE', url: string, path: string, body?: unknown): Promise<{ data: T; headers: Headers }> {
  requireWalletCurrency();
  const token = secret('WALLET_API_TOKEN');
  if (!token) throw new Error('WALLET_API_TOKEN is not set; add it to .env');
  for (let attempt = 1; ; attempt++) {
    requireWalletCurrency();
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch((e: Error) => {
      throw method === 'GET' ? new TransientError(e.message) : e;
    });
    if (res.status === 429) {
      const wait = Math.min(Number(res.headers.get('retry-after')) || 60, 120);
      if (method !== 'GET') throw new Error(`Wallet ${method} ${path} failed: rate limited`);
      if (currentRuntime()) throw new RetryAfterError(new Date(Date.now() + wait * 1000).toISOString());
      if (attempt >= 5) throw new Error(`Wallet ${method} ${path} failed: rate limited`);
      console.error(`rate limited, waiting ${wait}s`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) {
      const code = method !== 'GET' ? await res.json().then((j: any) => (typeof j?.code === 'string' ? ` (${j.code.slice(0, 60)})` : ''), () => '') : '';
      const Failure = method === 'GET' && res.status >= 500 ? TransientError : Error;
      throw new Failure(`Wallet ${method} ${path} failed: ${res.status}${code}`);
    }
    const data = await res.json().catch((e: Error) => {
      // a parse error can quote the body
      throw method === 'GET' ? new TransientError(`Wallet ${method} ${path} failed: unreadable answer`) : e;
    });
    return { data: data as T, headers: res.headers };
  }
}

const query = <T>(path: string, params: Params) => {
  const q = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => [v].flat().map((x) => [k, String(x)])));
  return call<T>('GET', `${BASE}${path}?${q}`, path);
};

export const get = async <T = any>(path: string, params: Params = {}): Promise<T> => (await query<T>(path, params)).data;

/** `get` plus Wallet's change revision (the same on every list until any data changes) and whether a bank sync is running there. */
export async function getWithRev<T = any>(path: string, params: Params = {}): Promise<{ data: T; rev?: string; syncing: boolean }> {
  const { data, headers } = await query<T>(path, params);
  return { data, rev: headers.get('x-last-data-change-rev') ?? undefined, syncing: headers.get('x-sync-in-progress') === 'true' };
}

export const post = async <T = any>(path: string, body: unknown): Promise<T> => (await call<T>('POST', `${BASE}${path}`, path, body)).data;

export const del = async <T = any>(path: string, ids: string[]): Promise<T> => (await call<T>('DELETE', `${BASE}${path}`, path, { ids })).data;

export async function* pages<T = any>(path: string, key: string, params: Params = {}): AsyncGenerator<T> {
  let offset: number | undefined = 0;
  while (offset !== undefined) {
    const r: any = await get(path, { ...params, limit: 200, offset });
    yield* r[key] as T[];
    offset = r.nextOffset;
  }
}
