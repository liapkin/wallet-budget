import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

process.env.DEMO = '1'; // nothing personal is seeded or read while loading
process.env.BUDGET_DB = ':memory:';
process.env.WALLET_API_TOKEN = 'fictional-test-token';
process.env.COINMARKETCAP_API_KEY = 'fictional-key';
const { db, getConfig, setConfig } = await import('./db.ts');
const { beginSync, runSyncStep, insertApiRecord } = await import('./sync.ts');
process.env.DEMO = '0';
setConfig({ ...getConfig(), currency: 'EUR', investing: { ...getConfig().investing, crypto: [], etfs: [] } });

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
type Fake = Record<string, any>;
const rec = (id: string, days = 1, more: Fake = {}): Fake => ({
  id, accountName: 'Fixture', category: { name: 'Groceries', group: { name: 'Food' } }, amount: { value: -10, currencyCode: 'EUR' },
  recordType: 'expense', recordDate: ago(days), note: 'corner shop', recordState: 'cleared', updatedAt: ago(30), ...more,
});

let remote: Fake[] = [];
let rev: string | undefined;
let pageSize = 200;
let calls: URL[] = [];
/** Runs before an answer is built; may change the remote data, throw, or answer itself. */
let hook: (url: URL) => Response | void = () => undefined;

const wallet = (t: TestContext) => t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
  const url = new URL(String(input));
  calls.push(url);
  const own = hook(url);
  if (own) return own;
  const headers: Record<string, string> = rev === undefined ? {} : { 'x-last-data-change-rev': rev, 'x-sync-in-progress': 'false' };
  const reply = (body: unknown) => Response.json(body, { headers });
  if (url.pathname.endsWith('/accounts')) return reply({ accounts: [] });
  if (url.pathname.endsWith('/categories')) return reply({ categories: [] });
  const q = url.searchParams;
  const dir = q.get('sortBy') === '+recordDate' ? 1 : -1;
  const rows = remote
    .filter((r) => q.getAll('recordDate').every((f) => (f.startsWith('gte.') ? r.recordDate >= f.slice(4) : r.recordDate < f.slice(3))))
    .filter((r) => !q.has('updatedAt') || r.updatedAt >= q.get('updatedAt')!.slice(4))
    .sort((a, b) => dir * a.recordDate.localeCompare(b.recordDate));
  const offset = Number(q.get('offset'));
  return reply({ records: rows.slice(offset, offset + pageSize), ...(offset + pageSize < rows.length && { nextOffset: offset + pageSize }) });
});

const finish = async (maxRequests = 50) => {
  let job = await runSyncStep({ maxRequests });
  for (let i = 0; i < 200 && job.status === 'running' && !job.nextRetryAt; i++) job = await runSyncStep({ maxRequests });
  return job;
};
const run = async (full = false) => {
  calls = [];
  beginSync(full);
  const job = await finish();
  assert.equal(job.status, 'succeeded', job.error ?? 'not finished');
  return job;
};
const ids = () => (db.prepare('SELECT ext_id AS id FROM records ORDER BY ext_id').all() as { id: string }[]).map((r) => r.id);
const row = (id: string) => db.prepare('SELECT * FROM records WHERE ext_id=?').get(id) as Fake;
const state = (key: string) => (db.prepare('SELECT value FROM sync_state WHERE key=?').get(key) as { value: string } | undefined)?.value;
const link = (id: string) => (db.prepare('SELECT key FROM core_links WHERE record_id=?').get(row(id).id) as { key: string } | undefined)?.key;

beforeEach(() => {
  db.exec('DELETE FROM records; DELETE FROM sync_state; DELETE FROM core_links; DELETE FROM accounts');
  remote = [];
  rev = undefined;
  pageSize = 200;
  calls = [];
  hook = () => undefined;
});

test('an unchanged rev makes exactly one Wallet request', async (t) => {
  wallet(t);
  remote = [rec('a')];
  rev = 'r1';
  await run();
  assert.equal(state('wallet_rev'), 'r1');
  const job = await run();
  assert.equal(calls.length, 1);
  assert.deepEqual([job.inserted, job.updated, job.deleted], [0, 0, 0]);
  rev = 'r2';
  await run();
  assert.ok(calls.length > 1);
  await run(true);
  assert.ok(calls.length > 1, 'full is never skipped');
});

test('a missing rev or a Wallet sync in progress takes the full path', async (t) => {
  wallet(t);
  remote = [rec('a')];
  rev = 'r1';
  await run();
  rev = undefined;
  await run();
  assert.ok(calls.length > 1);
  assert.equal(state('wallet_rev'), undefined);
  hook = (url) => (url.pathname.endsWith('/accounts')
    ? Response.json({ accounts: [] }, { headers: { 'x-last-data-change-rev': 'r1', 'x-sync-in-progress': 'true' } })
    : undefined);
  await run();
  assert.ok(calls.length > 1);
  assert.equal(state('wallet_rev'), undefined);
});

test('a record deleted remotely between two pages does not remove another one', async (t) => {
  wallet(t);
  remote = [rec('a', 5), rec('b', 4), rec('c', 3), rec('d', 2)];
  await run();
  pageSize = 2;
  let done = false;
  hook = (url) => {
    // second page of the deletion list: "a" goes, so "c" shifts onto the page already read
    if (!done && url.searchParams.get('offset') === '2' && url.searchParams.getAll('recordDate').length === 1 && !url.searchParams.has('updatedAt')) {
      done = true;
      remote = remote.filter((r) => r.id !== 'a');
    }
  };
  await run();
  assert.ok(done);
  assert.ok(ids().includes('c'));
});

test('a removed record disappears in the same sync, and unlisted arrivals are stored', async (t) => {
  wallet(t);
  remote = [rec('a'), rec('b', 2)];
  await run();
  // older than the records window and not edited lately: only the deletion list carries it
  remote = [rec('a'), rec('late', 40)];
  const job = await run();
  assert.deepEqual(ids(), ['a', 'late']);
  assert.deepEqual([job.inserted, job.deleted], [1, 1]);
});

test('an empty list deletes nothing and remembers no rev', async (t) => {
  wallet(t);
  remote = [rec('a')];
  rev = 'r1';
  await run();
  remote = [];
  rev = 'r2';
  await run();
  assert.deepEqual(ids(), ['a']);
  assert.equal(state('wallet_rev'), undefined);
});

test('the weekly full pass removes a record older than 90 days', async (t) => {
  wallet(t);
  remote = [rec('old', 200), rec('older', 300), rec('a')];
  await run();
  assert.equal(ids().length, 3, 'first sync is full');
  remote = [remote[1], remote[2]];
  await run();
  assert.equal(ids().length, 3, 'within the week only 90 days are compared');
  db.prepare("UPDATE sync_state SET value=? WHERE key='last_full'").run(ago(8));
  await run();
  assert.deepEqual(ids(), ['a', 'older']);
});

test('a cleared record that replaces a pending one keeps its group and core link', async (t) => {
  wallet(t);
  remote = [rec('pending', 3, { recordState: 'uncleared' }), rec('held', 3, { recordState: 'uncleared', amount: { value: -20, currencyCode: 'EUR' } })];
  await run();
  db.prepare("UPDATE records SET group_override='Mine' WHERE ext_id='pending'").run();
  db.prepare("INSERT INTO core_links (record_id, key) VALUES (?, 'rent')").run(row('pending').id);
  db.prepare("UPDATE records SET group_override='Old' WHERE ext_id='held'").run();
  remote = [rec('other', 1, { note: 'bakery' }), rec('cleared', 1), rec('taken', 2, { amount: { value: -20, currencyCode: 'EUR' } })];
  insertApiRecord(remote[2]);
  db.prepare("UPDATE records SET group_override='Theirs' WHERE ext_id='taken'").run();
  await run();
  assert.deepEqual(ids(), ['cleared', 'other', 'taken']);
  assert.equal(row('cleared').group_override, 'Mine', 'same merchant beats nearer date');
  assert.equal(link('cleared'), 'rent');
  assert.equal(row('other').group_override, null);
  assert.equal(row('taken').group_override, 'Theirs', 'a choice is never overwritten');
});

test('a bad record is skipped and counted, the others are stored', async (t) => {
  wallet(t);
  remote = [rec('a'), rec('bad-date', 2, { recordDate: `${ago(2)}x` }), rec('foreign', 2, { amount: { value: -1, currencyCode: 'USD' } }), rec('b', 3)];
  const job = await run();
  assert.deepEqual(ids(), ['a', 'b']);
  assert.deepEqual(job.warnings, ['2 payments skipped: no usable euro amount or date']);
  remote = [rec('a'), rec('none', 2, { amount: undefined })];
  assert.deepEqual((await run()).warnings, ['1 payment skipped: no usable euro amount or date']);
  assert.throws(() => insertApiRecord(remote[1]));
});

test('a difference in fields nothing reads writes nothing', async (t) => {
  wallet(t);
  remote = [rec('a', 1, { transfer: { type: 'paired', mirrorRecord: { id: 'm', amount: 1 } } })];
  await run();
  assert.deepEqual(JSON.parse(row('a').raw_json), { recordState: 'cleared', transfer: { type: 'paired', mirrorRecord: { id: 'm' } }, category: { group: { name: 'Food' } } });
  // a row saved whole by earlier code
  db.prepare("UPDATE records SET raw_json=? WHERE ext_id='a'").run(JSON.stringify(remote[0]));
  remote = [{ ...remote[0], photoCount: 0, photoIds: [] }];
  assert.equal(insertApiRecord(remote[0]), 'same');
  const job = await run();
  assert.deepEqual([job.inserted, job.updated], [0, 0]);
  assert.match(row('a').raw_json, /corner shop/);
  for (const change of [{ recordState: 'uncleared' }, { transfer: undefined }, { category: { name: 'Groceries', group: { name: 'Home' } } }]) {
    assert.equal(insertApiRecord({ ...remote[0], ...change }), 'updated');
    insertApiRecord(remote[0]);
  }
});

test('a dropped connection is retried a minute later, three times at most', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  wallet(t);
  remote = [rec('a')];
  let failures = 1;
  hook = (url) => {
    if (!url.pathname.endsWith('/records') || !failures) return;
    failures--;
    if (failures % 2) return new Response('no', { status: 502 });
    throw new TypeError('fetch failed');
  };
  beginSync();
  let job = await finish();
  assert.equal(job.status, 'running');
  assert.equal(Date.parse(job.nextRetryAt!) - Date.now(), 60_000);
  t.mock.timers.tick(61_000);
  assert.equal((await finish()).status, 'succeeded');
  assert.deepEqual(ids(), ['a']);

  failures = 4;
  beginSync();
  for (let i = 0; i < 3; i++) {
    assert.equal((await finish()).status, 'running');
    t.mock.timers.tick(61_000);
  }
  job = await finish();
  assert.equal(job.status, 'failed');

  hook = () => new Response('no', { status: 400 });
  beginSync();
  assert.equal((await finish()).status, 'failed');
});

test('records stored by a sync that then failed are grouped by the next one', async (t) => {
  wallet(t);
  remote = [rec('a')];
  hook = (url) => (url.searchParams.getAll('recordDate').length === 1 && !url.searchParams.has('updatedAt') ? new Response('no', { status: 400 }) : undefined);
  beginSync();
  assert.equal((await finish()).status, 'failed');
  assert.equal(row('a').month, null);
  hook = () => undefined;
  await run();
  assert.ok(row('a').month);
});

test('the request budget is kept through both deletion passes', async (t) => {
  const fetched = wallet(t);
  remote = [rec('a', 1), rec('b', 2), rec('c', 3)];
  await run();
  pageSize = 1;
  remote = remote.slice(0, 2);
  beginSync();
  let job;
  do {
    const before = fetched.mock.callCount();
    job = await runSyncStep({ maxRequests: 1 });
    assert.ok(fetched.mock.callCount() - before <= 1);
  } while (job.status === 'running');
  assert.deepEqual(ids(), ['a', 'b']);
});

test('the edited list starts ten minutes early', async (t) => {
  wallet(t);
  db.prepare("INSERT INTO sync_state (key, value) VALUES ('last_updated_at', '2026-01-01T12:00:00.000Z')").run();
  await run();
  assert.equal(calls.find((u) => u.searchParams.has('updatedAt'))!.searchParams.get('updatedAt'), 'gte.2026-01-01T11:50:00.000Z');
});

test('cursors saved by earlier code finish without wrong deletions', async (t) => {
  wallet(t);
  remote = [rec('a'), rec('b', 2)];
  await run();
  const put = db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)');
  const old = { full: false, startedAt: ago(0), start: ago(9).slice(0, 10), end: ago(-1).slice(0, 10), windowFrom: ago(9).slice(0, 10), inserted: 0, updated: 0, deleted: 0 };
  put.run('sync_cursor', JSON.stringify({ ...old, stage: 'deletions', offset: 200, deleteFrom: ago(90).slice(0, 10), remoteIds: ['gone'] }));
  put.run('sync_job', JSON.stringify({ status: 'running' }));
  assert.equal((await finish()).status, 'succeeded');
  assert.deepEqual(ids(), ['a', 'b']);
  db.prepare("UPDATE records SET month=NULL").run();
  put.run('sync_cursor', JSON.stringify({ ...old, stage: 'pipeline', updated: 1 }));
  put.run('sync_job', JSON.stringify({ status: 'running' }));
  assert.equal((await finish()).status, 'succeeded');
  assert.ok(row('a').month);
});
