import { test } from 'node:test';
import assert from 'node:assert/strict';
import { questions, type AskRow } from './ask.ts';

const row = (id: number, over: Partial<AskRow> = {}): AskRow =>
  ({ id, note: 'Corner Place', account: 'Main', amountCents: -5075, dateUtc: '2026-05-13T10:00:00Z', suggestion: null, ...over });
const past = [...Array(5).fill({ note: 'Bistro', grp: 'Cafes' }), ...Array(3).fill({ note: 'Mall', grp: 'Shopping' }), { note: 'Corner Place', grp: 'Kiosk' }, ...Array(9).fill({ note: 'x', grp: 'Other' })];
const ask = (rows: AskRow[], today = '2026-05-15') => questions(rows, past, today, 'EUR');

test('two answers: the suggestion, then what the same shop was, then the most common groups; never Other', () => {
  assert.deepEqual(ask([row(1, { suggestion: { group: 'Shopping' } })])[0]!.groups, ['Shopping', 'Kiosk']);
  assert.deepEqual(ask([row(1)])[0]!.groups, ['Kiosk', 'Cafes']);
  assert.deepEqual(ask([row(1, { note: 'New', suggestion: { group: 'Other' } })])[0]!.groups, ['Cafes', 'Shopping']);
});

test('the text has the amount, the shop and the day', () => {
  assert.equal(ask([row(1)])[0]!.text, '€50.75, Corner Place, Wed 13 May');
  assert.equal(ask([row(1, { note: ' ' })])[0]!.text, '€50.75, from Main, Wed 13 May');
});

test('account and card numbers never reach the text', () => {
  for (const note of ['To GR16 0110 1250 0000 0001 2300 695 Nikos', 'To GR1601101250000000012300695 Nikos', 'Nikos 4111111111111111', 'GR16-0110-1250-0000 Nikos']) {
    const { text } = ask([row(1, { note })])[0]!;
    assert.match(text, /Nikos/);
    assert.doesNotMatch(text.replace('€50.75', '').replace('13 May', ''), /\d/);
  }
});

test('an account named after its number is not shown either', () => {
  assert.equal(ask([row(1, { note: 'GR16 0110 1250 0000 0001 2300 695', account: 'GR1601101250000000012300695' })])[0]!.text, '€50.75, no note, Wed 13 May');
  assert.equal(ask([row(1, { note: null, account: 'Card 1234' })])[0]!.text, '€50.75, from Card, Wed 13 May');
});

test('only the last seven days and amounts worth asking about, newest first', () => {
  const rows = [row(1, { dateUtc: '2026-05-07T10:00:00Z' }), row(2, { dateUtc: '2026-05-08T10:00:00Z' }), row(3), row(4, { amountCents: -499 }), row(5, { amountCents: 900 })];
  assert.deepEqual(ask(rows).map((q) => q.id), [3, 2]);
});
