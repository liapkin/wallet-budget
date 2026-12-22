import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merchantOf, possibleDuplicates, pairKey, suggestGroup, monthClose, yearReview } from './insights.ts';
import { seedToConfig } from './seed.ts';
import { readFileSync } from 'node:fs';
import type { Rec } from './types.ts';

const rec = (id: number, dateUtc: string, amountCents: number, o: Partial<Rec> = {}): Rec => ({
  id, source: 'api', account: 'a', category: 'c', amountCents, type: 'Expenses', paymentType: 'CARD', note: '', dateUtc, groupOverride: null, ...o,
});

test('possibleDuplicates: close amount, close date, different account', () => {
  const a = rec(1, '2026-05-01T10:00:00Z', -2500, { account: 'x' });
  const b = rec(2, '2026-05-04T10:00:00Z', -2505, { account: 'y' });
  assert.deepEqual(possibleDuplicates([b, a]), [{ a, b }]);
  assert.equal(possibleDuplicates([a, b], new Set([pairKey(1, 2)])).length, 0);
});

test('possibleDuplicates: rejects far dates, big diff, same account and type, income', () => {
  const a = rec(1, '2026-05-01T10:00:00Z', -2500, { account: 'x' });
  assert.equal(possibleDuplicates([a, rec(2, '2026-05-09T10:00:00Z', -2500, { account: 'y' })]).length, 0);
  assert.equal(possibleDuplicates([a, rec(2, '2026-05-02T10:00:00Z', -2511, { account: 'y' })]).length, 0);
  assert.equal(possibleDuplicates([a, rec(2, '2026-05-02T10:00:00Z', -2500, { account: 'x' })]).length, 0);
  assert.equal(possibleDuplicates([a, rec(2, '2026-05-02T10:00:00Z', 2500, { account: 'y', type: 'Income' })]).length, 0);
  // 1% cap beats the 10 cent cap on small amounts
  assert.equal(possibleDuplicates([rec(1, '2026-05-01T10:00:00Z', -500, { account: 'x' }), rec(2, '2026-05-01T10:00:00Z', -508, { account: 'y' })]).length, 0);
});

test('suggestGroup: best overlap wins, none when no overlap', () => {
  const known = [
    { note: 'Lidl Athens 123', group: 'Groceries' },
    { note: 'Shell fuel station', group: 'Transport' },
    { note: 'unknown', group: 'Other' },
  ];
  const s = suggestGroup(rec(1, '2026-05-01T10:00:00Z', -100, { note: 'LIDL ATHENS 987' }), known)!;
  assert.equal(s.group, 'Groceries');
  assert.equal(s.confidence, 1);
  assert.equal(suggestGroup(rec(1, '2026-05-01T10:00:00Z', -100, { note: 'zzz' }), known), null);
});

const closeCfg = () => {
  const cfg = seedToConfig(JSON.parse(readFileSync(new URL('../../config/seed-config.example.json', import.meta.url), 'utf8')));
  const g = cfg.allocation.goals;
  cfg.allocation.payrollAccount = 'Main';
  cfg.allocation.investmentAccounts = ['Broker'];
  Object.assign(g.emergency, { target: 100000, accounts: ['Emerg'], depositTo: 'Emerg', perMonth: 0 });
  Object.assign(g.sinking, { target: 50000, accounts: ['Sink'], depositTo: 'Sink', perMonth: 20000 });
  return cfg;
};
const by = (items: ReturnType<typeof monthClose>) => Object.fromEntries(items.map((i) => [i.key, i.cents]));

test('monthClose: priority order, each step capped by gap, perMonth and what is left', () => {
  const cfg = closeCfg();
  const items = monthClose(cfg, { Main: 150000, Emerg: 40000, Sink: 0 }, { leftOver: 99999 });
  assert.deepEqual(items.map((i) => i.key), ['emergency', 'sinking', 'invest']);
  assert.equal(items.every((i) => i.from === 'Main'), true);
  assert.deepEqual(by(items), { emergency: 60000, sinking: 20000, invest: 70000 });
  assert.deepEqual(items.map((i) => i.gap).slice(0, 2), [60000, 50000]);
  assert.ok(items.reduce((s, i) => s + i.cents, 0) <= 150000);
  assert.equal(items[2].to, 'Broker');
});

test('monthClose: sinking is optional and never offered for investing, wherever it stays', () => {
  const cfg = closeCfg();
  const full = { Main: 900000, Emerg: 100000 };
  const items = monthClose(cfg, full, { leftOver: 50000 });
  assert.deepEqual(items.map((i) => !!i.optional), [false, true, false]);
  assert.deepEqual(by(items), { emergency: 0, sinking: 20000, invest: 30000 });
  // kept on the payroll account
  cfg.allocation.goals.sinking.depositTo = 'Main';
  assert.deepEqual(by(monthClose(cfg, full, { leftOver: 50000 })), { emergency: 0, invest: 30000 });
  // a full fund leaves everything
  assert.equal(by(monthClose(cfg, { ...full, Sink: 50000 }, { leftOver: 50000 }))['invest'], 50000);
});

test('monthClose: payroll balance 0 gives zero transfers', () => {
  const items = monthClose(closeCfg(), { Main: 0 }, { leftOver: 5000 });
  assert.equal(items.every((i) => i.cents === 0), true);
});

test('monthClose: met goal is 0, negative leftOver gives 0 invest, no payroll gives none', () => {
  const cfg = closeCfg();
  const r = by(monthClose(cfg, { Main: 100000, Emerg: 100000, Sink: 60000 }, { leftOver: -5 }));
  assert.deepEqual(r, { emergency: 0, sinking: 0, invest: 0 });
  cfg.allocation.payrollAccount = null;
  assert.deepEqual(monthClose(cfg, { Main: 1 }, { leftOver: 1 }), []);
});

test('monthClose: step into the payroll account is skipped', () => {
  const cfg = closeCfg();
  cfg.allocation.goals.emergency.depositTo = 'Main';
  const items = monthClose(cfg, { Main: 100000 }, { leftOver: 1 });
  assert.deepEqual(items.map((i) => i.key), ['sinking', 'invest']);
});

test('yearReview: totals, deltas, best and worst month', () => {
  const c = (cents: number) => ({ cents, count: 1 });
  const s = {
    '2025-01': { Food: c(100), Income: c(-900) },
    '2026-01': { Food: c(300), Fun: c(50), Income: c(-900) },
    '2026-02': { Food: c(100) },
  };
  const y = yearReview(s, 2026, ['Income']);
  assert.equal(y.totalCents, 450);
  assert.equal(y.prevTotalCents, 100);
  assert.deepEqual(y.groups, [
    { group: 'Food', cents: 400, prevCents: 100, deltaCents: 300 },
    { group: 'Fun', cents: 50, prevCents: 0, deltaCents: 50 },
  ]);
  assert.deepEqual(y.best, { month: '2026-02', cents: 100 });
  assert.deepEqual(y.worst, { month: '2026-01', cents: 350 });
  assert.equal(yearReview({}, 2026, []).best, null);
});

test('merchantOf folds Greek lookalike capitals in mixed-script words to Latin', () => {
  assert.equal(merchantOf('\u039cARKET LOCAL A\u039dO'), 'market local ano'); // Greek Mu, Nu among Latin letters
  assert.equal(merchantOf('\u03a5ELLOW STORES CIT\u03a5'), 'yellow stores city'); // Greek Upsilon
  assert.equal(merchantOf('\u03a3\u039f\u03a5\u03a0\u0395\u03a1'), '\u03c3\u03bf\u03c5\u03c0\u03b5\u03c1'); // all-Greek word stays Greek
});
