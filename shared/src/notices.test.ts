import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notices } from './notices.ts';
import type { RecurringItem } from './recurring.ts';

type Input = Parameters<typeof notices>[0];
type Row = Input['rows'][number];

const TODAY = '2026-12-20';
let nextId = 1;
const row = (day: string, cents: number, note = 'Acme', grp = 'Fun', account = 'Bank'): Row =>
  ({ id: nextId++, account, note, grp, amountCents: -cents, dateUtc: `${day}T10:00:00Z` });
const item = (over: Partial<RecurringItem> = {}): RecurringItem => ({
  merchant: 'netflix', note: 'Netflix', group: 'Subs', cents: 1000, lastDay: '2026-12-01', nextDay: '2027-01-01', count: 4, rise: null, ...over,
});
const run = (over: Partial<Input> = {}) => notices({
  today: TODAY, salaryCents: 200_000, belowZeroDay: null, recurring: [], yearly: [], rows: [], hot: {}, limits: [], hasLastMonth: false, cashCountedOn: null, dismissed: new Set(), ...over,
});
const keys = (over: Partial<Input>) => run(over).map((n) => n.key);

test('nothing to say', () => assert.deepEqual(run(), []));

test('short', () => {
  assert.deepEqual(run({ belowZeroDay: '2026-12-28' }), [
    { key: 'short:2026-12', kind: 'short', label: '', cents: null, refCents: null, day: '2026-12-28', group: null, month: '2026-12' },
  ]);
});

test('twice: same account, merchant and amount within a day', () => {
  const a = row('2026-12-18', 900);
  const b = row('2026-12-19', 900, 'ACME #123');
  assert.deepEqual(run({ rows: [b, a] }), [
    { key: `twice:${a.id}-${b.id}`, kind: 'twice', label: 'ACME #123', cents: 900, refCents: null, day: '2026-12-19', group: 'Fun', month: '2026-12' },
  ]);
});

test('twice: not when accounts, amounts, merchants differ or two days apart', () => {
  const cases: Row[][] = [
    [row('2026-12-18', 900), row('2026-12-18', 900, 'Acme', 'Fun', 'Cash')],
    [row('2026-12-18', 900), row('2026-12-18', 901)],
    [row('2026-12-18', 900), row('2026-12-18', 900, 'Other shop')],
    [row('2026-12-17', 900), row('2026-12-19', 900)],
    [row('2026-12-18', 900, '#12'), row('2026-12-18', 900, '#12')],
  ];
  for (const rows of cases) assert.deepEqual(run({ rows }), []);
});

test('twice: latest within the last 14 days', () => {
  assert.equal(run({ rows: [row('2026-12-07', 900), row('2026-12-07', 900)] }).length, 1);
  assert.equal(run({ rows: [row('2026-12-06', 900), row('2026-12-06', 900)] }).length, 0);
});

test('twice: minimum amount is the lower of 1% of salary and 500 cents', () => {
  const pair = (cents: number) => [row('2026-12-18', cents), row('2026-12-18', cents)];
  assert.equal(run({ rows: pair(500) }).length, 1);
  assert.equal(run({ rows: pair(499) }).length, 0);
  assert.equal(run({ rows: pair(300), salaryCents: 30_000 }).length, 1);
  assert.equal(run({ rows: pair(499), salaryCents: 0 }).length, 0);
  assert.equal(run({ rows: pair(500), salaryCents: 0 }).length, 1);
});

test('twice: skipped when the merchant did this before', () => {
  const rows = [row('2026-10-01', 600), row('2026-10-01', 600), row('2026-12-18', 900), row('2026-12-18', 900)];
  assert.deepEqual(run({ rows }), []);
});

test('missing: more than 5 days late', () => {
  assert.deepEqual(keys({ recurring: [item({ nextDay: '2026-12-14' })] }), ['missing:netflix:2026-12-14']);
  assert.deepEqual(keys({ recurring: [item({ nextDay: '2026-12-15' })] }), []);
});

test('rise', () => {
  const [n] = run({ recurring: [item({ cents: 1200, rise: { fromCents: 1000, toCents: 1200 } })] });
  assert.deepEqual(n, { key: 'rise:netflix:1200', kind: 'rise', label: 'Netflix', cents: 1200, refCents: 1000, day: '2026-12-01', group: 'Subs', month: '2026-12' });
});

const history = (n: number, cents = 1000) => Array.from({ length: n }, (_, i) => row(`2026-10-${String(i + 1).padStart(2, '0')}`, cents, `shop ${'abcdefghij'[i]}xx`));

test('large', () => {
  const big = row('2026-12-10', 5000, 'Ikea');
  assert.deepEqual(run({ rows: [...history(8), big] }), [
    { key: `large:${big.id}`, kind: 'large', label: 'Ikea', cents: 5000, refCents: 1000, day: '2026-12-10', group: 'Fun', month: '2026-12' },
  ]);
});

test('large: thresholds', () => {
  const at = (cents: number, hist = history(8), over: Partial<Input> = {}) => run({ rows: [...hist, row('2026-12-10', cents, 'Ikea')], ...over }).length;
  assert.equal(at(4001), 1);
  assert.equal(at(4000), 0); // 2% of salary
  assert.equal(at(3000, history(8), { salaryCents: 0 }), 0); // 3x median
  assert.equal(at(3001, history(8), { salaryCents: 0 }), 1);
  assert.equal(at(5000, history(7)), 0);
  assert.equal(at(5000, history(8), { recurring: [item({ merchant: 'ikea' })] }), 0);
});

test('large: history is the 6 months before the window', () => {
  const old = history(8).map((r) => ({ ...r, dateUtc: r.dateUtc.replace('2026-10', '2026-05') }));
  assert.deepEqual(run({ rows: [...old, row('2026-12-10', 5000, 'Ikea')] }), []);
});

test('new: third payment of a merchant that started after history did', () => {
  const sub = (days: string[]) => days.map((d) => row(d, 1000, 'Netflix'));
  const three = item({ count: 3 });
  const oldest = row('2026-08-27', 100, 'bakery');
  const rows = [oldest, ...sub(['2026-10-01', '2026-11-01', '2026-12-01'])];
  assert.deepEqual(keys({ recurring: [three], rows }), ['new:netflix']);
  // earlier payments of the same merchant
  assert.deepEqual(keys({ recurring: [three], rows: [...rows, ...sub(['2026-09-20'])] }), []);
  // history just starts there
  assert.deepEqual(keys({ recurring: [three], rows: [{ ...oldest, dateUtc: '2026-08-28T10:00:00Z' }, ...rows.slice(1)] }), []);
  assert.deepEqual(keys({ recurring: [item({ count: 4 })], rows }), []);
});

test('hot', () => {
  const hot = { Fun: { cents: 30_000, avgCents: 10_000 } };
  assert.deepEqual(run({ hot }), [
    { key: 'hot:Fun:2026-12', kind: 'hot', label: 'Fun', cents: 30_000, refCents: 10_000, day: null, group: 'Fun', month: '2026-12' },
  ]);
  assert.deepEqual(run({ hot, today: '2026-12-09' }), []);
  assert.equal(run({ hot, today: '2026-12-10' }).length, 1);
  assert.deepEqual(run({ hot: { Fun: { cents: 15_000, avgCents: 10_000 } } }), []); // not above 1.5x
  assert.deepEqual(run({ hot: { Fun: { cents: 3000, avgCents: 1000 } } }), []); // excess not above 1% of salary
  assert.deepEqual(run({ hot: { Fun: { cents: 30_000, avgCents: 0 } } }), []);
});

test('hot: skipped for a group with a large notice', () => {
  const rows = [...history(8), row('2026-12-10', 5000, 'Ikea')];
  assert.deepEqual(run({ rows, hot: { Fun: { cents: 30_000, avgCents: 10_000 } } }).map((n) => n.kind), ['large']);
});

test('yearly: within 30 days', () => {
  const y = (nextDay: string) => ({ label: 'Insurance', cents: 20_000, nextDay });
  assert.deepEqual(run({ yearly: [y('2027-01-19')] }), [
    { key: 'yearly:Insurance:2027-01-19', kind: 'yearly', label: 'Insurance', cents: 20_000, refCents: null, day: '2027-01-19', group: null, month: '2027-01' },
  ]);
  assert.equal(run({ yearly: [y(TODAY)] }).length, 1);
  assert.equal(run({ yearly: [y('2027-01-20')] }).length, 0);
  assert.equal(run({ yearly: [y('2026-12-19')] }).length, 0);
});

test('recap: first week, about the previous month', () => {
  assert.deepEqual(run({ today: '2027-01-07', hasLastMonth: true }), [
    { key: 'recap:2026-12', kind: 'recap', label: '', cents: null, refCents: null, day: null, group: null, month: '2026-12' },
  ]);
  assert.deepEqual(run({ today: '2027-01-08', hasLastMonth: true }), []);
  assert.deepEqual(run({ today: '2027-01-07' }), []);
});

test('priority order, dismissed removed before the cap of 5', () => {
  const input: Partial<Input> = {
    today: '2026-12-10',
    belowZeroDay: '2026-12-28',
    recurring: [item({ merchant: 'gym', nextDay: '2026-12-01' }), item({ rise: { fromCents: 900, toCents: 1000 } })],
    yearly: [{ label: 'Tax', cents: 1, nextDay: '2026-12-31' }],
    rows: [row('2026-12-09', 900), row('2026-12-09', 900)],
    hot: { Food: { cents: 30_000, avgCents: 10_000 } },
    hasLastMonth: true,
  };
  assert.deepEqual(run(input).map((n) => n.kind), ['short', 'twice', 'missing', 'rise', 'hot']);
  assert.deepEqual(run({ ...input, dismissed: new Set(['short:2026-12']) }).map((n) => n.kind), ['twice', 'missing', 'rise', 'hot', 'yearly']);
});

test('limit: one per group and month, after short and twice, before the rest', () => {
  const limits = [{ group: 'Fun', cents: 900, limit: 1000, over: false }];
  const n = run({ limits, belowZeroDay: '2026-12-28', recurring: [item({ nextDay: '2026-12-01' })] });
  assert.deepEqual(n.map((x) => x.kind), ['short', 'limit', 'missing']);
  assert.deepEqual(n[1], { key: 'limit:Fun:2026-12', kind: 'limit', label: 'Fun', cents: 900, refCents: 1000, day: null, group: 'Fun', month: '2026-12' });
  assert.deepEqual(keys({ limits, dismissed: new Set(['limit:Fun:2026-12']) }), []);
});

test('count: a week after the last count, a new key each week, last in line', () => {
  assert.deepEqual(keys({ cashCountedOn: '2026-12-14' }), []);
  assert.deepEqual(run({ cashCountedOn: '2026-12-13' }), [
    { key: 'count:2026-12-13:1', kind: 'count', label: '', cents: null, refCents: null, day: '2026-12-13', group: null, month: '2026-12' },
  ]);
  assert.deepEqual(keys({ cashCountedOn: '2026-12-06' }), ['count:2026-12-06:2']);
  assert.deepEqual(keys({ cashCountedOn: '2026-12-06', dismissed: new Set(['count:2026-12-06:2']) }), []);
  assert.deepEqual(keys({ cashCountedOn: '2026-12-13', belowZeroDay: '2026-12-28' }), ['short:2026-12', 'count:2026-12-13:1']);
});
