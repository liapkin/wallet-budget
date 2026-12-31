import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from './classify.ts';
import type { Config, Rec } from './types.ts';

const cfg = {
  wallet: {
    merchantKeywords: [
      { keyword: 'EFOOD', group: 'Takeout' },
      { keyword: 'ATM ', group: 'Cash withdrawal' },
      { keyword: 'Top-Up by', group: 'Transfer' },
      { keyword: 'PAYROLL', group: 'Salary' },
    ],
    excludedGroups: ['Cash withdrawal', 'Transfer'],
    incomeGroups: ['Salary', 'Income'],
    categoryMap: [{ walletCategory: 'Fuel', group: 'Fuel' }, { walletCategory: 'Transfer', group: 'Transfer' }],
  },
} as Config;
const rec = (o: Partial<Rec>): Rec => ({
  id: 1, source: 'import', account: 'a', category: 'Fuel', amountCents: -100, type: 'Expenses', paymentType: 'CASH', note: '', dateUtc: '2026-01-01T00:00:00Z', groupOverride: null, ...o,
});

test('keywords match notes a bank wrote with Greek lookalike letters', () => {
  // EFOOD and ATM with Greek capitals
  assert.equal(classify(rec({ note: '\u0395F\u039f\u039fD' }), cfg), 'Takeout');
  assert.equal(classify(rec({ note: '\u0391\u03a4\u039c 12' }), cfg), 'Cash withdrawal');
  const greek = { wallet: { ...cfg.wallet, merchantKeywords: [{ keyword: '\u0391\u03a4\u039c', group: 'Cash withdrawal' }] } } as Config;
  assert.equal(classify(rec({ note: '\u0391\u03a4\u039c 12' }), greek), 'Cash withdrawal');
  assert.equal(classify(rec({ note: 'Treatment' }), greek), 'Fuel');
});

test('a Wallet category named like a spending group needs no map entry', () => {
  const c = { wallet: { ...cfg.wallet, groups: ['Kiosk', 'Cafes', 'Income'], categoryMap: [{ walletCategory: 'Food & Drinks', group: 'Cafes' }] } } as Config;
  const r = (category: string, o: Partial<Rec> = {}) => classify(rec({ category, parentCategory: 'Food & Drinks', ...o }), c);
  assert.equal(r('Kiosk'), 'Kiosk');
  assert.equal(r('Snacks'), 'Cafes');
  assert.equal(r('Income'), 'Cafes');
  assert.equal(r('Kiosk', { type: 'Income' }), 'Income');
  c.wallet.categoryMap.push({ walletCategory: 'Kiosk', group: 'Cafes' });
  assert.equal(r('Kiosk'), 'Cafes');
});

test('precedence', () => {
  assert.equal(classify(rec({ groupOverride: 'Car', type: 'Income', note: 'efood' }), cfg), 'Car');
  assert.equal(classify(rec({ type: 'Income', note: 'efood' }), cfg), 'Takeout');
  assert.equal(classify(rec({ note: 'Order EFood 123' }), cfg), 'Takeout');
  assert.equal(classify(rec({ note: 'shell' }), cfg), 'Fuel');
  assert.equal(classify(rec({ type: 'Income', note: 'Google Pay Top-Up by *1234' }), cfg), 'Transfer');
  assert.equal(classify(rec({ note: 'ATM NB123 ', category: 'Unknown Expense' }), cfg), 'Cash withdrawal');
  assert.equal(classify(rec({ groupOverride: 'Car', note: 'ATM NB1 ' }), cfg), 'Car');
  assert.equal(classify(rec({ category: 'Other', note: 'x' }), cfg), 'Other');
});

test('unmapped category falls back to its parent category', () => {
  const c = { wallet: { ...cfg.wallet, categoryMap: [{ walletCategory: 'Shopping', group: 'Shopping' }, { walletCategory: 'Fuel', group: 'Fuel' }] } } as Config;
  assert.equal(classify(rec({ category: 'Kids', parentCategory: 'Shopping' }), c), 'Shopping');
  assert.equal(classify(rec({ category: 'Fuel', parentCategory: 'Shopping' }), c), 'Fuel');
  assert.equal(classify(rec({ category: 'Missing', parentCategory: 'Others' }), c), 'Other');
});

test('income classification', () => {
  const inc = (o: Partial<Rec>) => rec({ type: 'Income', category: 'Other', ...o });
  assert.equal(classify(inc({ note: 'ACME PAYROLL 10' }), cfg), 'Salary');
  assert.equal(classify(inc({ category: 'Transfer', note: 'x' }), cfg), 'Transfer');
  assert.equal(classify(inc({ category: 'Fuel', note: 'x' }), cfg), 'Income');
  assert.equal(classify(inc({ note: 'efood refund' }), cfg), 'Takeout');
  assert.equal(classify(inc({ note: 'unknown' }), cfg), 'Income');
  assert.notEqual(classify(rec({ note: 'ACME PAYROLL', category: 'Fuel' }), cfg), 'Salary');
});

test('a paired transfer between own accounts is never spending or income', () => {
  const paired = (o: Partial<Rec>) => classify(rec({ pairedTransfer: true, ...o }), cfg);
  assert.equal(paired({ note: 'efood' }), 'Transfer');
  assert.equal(paired({ type: 'Income', note: 'ACME PAYROLL', category: 'Other' }), 'Transfer');
  assert.equal(paired({ note: 'ATM NB1 ' }), 'Cash withdrawal');
  assert.equal(paired({ note: 'efood', groupOverride: 'Car' }), 'Car');
});
