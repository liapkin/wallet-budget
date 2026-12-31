import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learnGroups, unsure } from './learn.ts';
import type { Config, Rec } from './types.ts';

const cfg = {
  wallet: {
    merchantKeywords: [{ keyword: 'EFOOD', group: 'Takeout' }],
    groups: ['Takeout', 'Shopping', 'Health', 'Cafes', 'Loan', 'Income', 'Other'],
    excludedGroups: ['Loan'], incomeGroups: ['Income'], categoryMap: [],
  },
} as unknown as Config;
let id = 0;
const rec = (note: string, category: string, o: Partial<Rec> = {}): Rec => ({
  id: ++id, source: 'api', account: 'a', category, amountCents: -100, type: 'Expenses', paymentType: 'CASH', note,
  dateUtc: new Date(Date.UTC(2026, 0, 1) + id * 86_400_000).toISOString(), groupOverride: null, ...o,
});
const learned = (recs: Rec[]) => recs.map((r) => learnGroups(recs, cfg).get(r.id) ?? null);

test('three agreeing records teach the later ones, whatever Wallet says and in any input order', () => {
  const recs = [rec('Pharmacy Nikos', 'Health'), rec('PHARMACY NIKOS 12', 'Health'), rec('Pharmacy Nikos', 'Health'), rec('Pharmacy Nikos', 'Shopping'), rec('Pharmacy Nikos', 'Shopping')];
  assert.deepEqual(learned(recs), [null, null, null, 'Health', 'Health']);
  assert.equal(learnGroups([...recs].reverse(), cfg).get(recs[4]!.id), 'Health');
});

test('two records, or records that disagree, teach nothing', () => {
  assert.deepEqual(learned([rec('Hardware', 'Cafes'), rec('Hardware', 'Cafes'), rec('Hardware', 'Shopping')]), [null, null, null]);
  assert.deepEqual(learned([rec('Bazaar', 'Health'), rec('Bazaar', 'Shopping'), rec('Bazaar', 'Cafes')]), [null, null, null]);
});

test('two manual corrections outvote the older records; a manual group and a keyword are never changed', () => {
  const recs = [
    ...Array.from({ length: 5 }, () => rec('Corner', 'Shopping')),
    rec('Corner', 'Shopping', { groupOverride: 'Cafes' }), rec('Corner', 'Shopping', { groupOverride: 'Cafes' }),
    rec('Corner', 'Shopping'), rec('Corner', 'Shopping', { groupOverride: 'Health' }),
    rec('Efood', 'Cafes'), rec('Efood', 'Cafes'),
  ];
  assert.deepEqual(learned(recs).slice(-4), ['Cafes', null, null, null]);
});

test('records without a merchant, in excluded groups or still unclassified neither learn nor teach', () => {
  const recs = [rec('', 'Health'), rec('', 'Health'), rec('', 'Health'), rec('', 'Shopping'), rec('Bank', 'Loan'), rec('Bank', 'Loan'), rec('Bank', 'Loan'), rec('Bank', 'Shopping'),
    rec('Kiosko', 'Unknown'), rec('Kiosko', 'Unknown'), rec('Kiosko', 'Cafes')];
  assert.ok(learned(recs).every((g) => g === null));
});

test('unsure: only recent records of a merchant with mixed history, until answered', () => {
  const rows = [rec('Thomas', 'Cafes'), rec('Thomas', 'Shopping'), rec('Thomas', 'Cafes'), rec('Thomas', 'Health', { groupOverride: 'Health' }), rec('New shop', 'Cafes'), rec('New shop', 'Cafes'), rec('New shop', 'Cafes'), rec('Efood', 'Cafes')]
    .map((r) => ({ ...r, grp: r.groupOverride ?? r.category }));
  assert.deepEqual(unsure(rows, cfg, ''), [rows[2]!.id]);
  assert.deepEqual(unsure(rows, cfg, rows[3]!.dateUtc), []);
});
