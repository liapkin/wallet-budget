import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEntry } from './quick-entry.ts';

const TODAY = '2026-12-22'; // Tuesday

const ok: [string, string, number, string?][] = [
  ['coffee 3', 'coffee', 300],
  ['coffee 3.5', 'coffee', 350],
  ['coffee 3,50', 'coffee', 350],
  ['coffee 12.50', 'coffee', 1250],
  ['coffee €3', 'coffee', 300],
  ['coffee 3€', 'coffee', 300],
  ['coffee $ 3', 'coffee', 300],
  ['coffee 3 EUR', 'coffee', 300],
  ['coffee 3euro', 'coffee', 300],
  ['καφές 3 Ευρώ', 'καφές', 300],
  ['3 Coffee', 'Coffee', 300],
  ['7 eleven 3.50', '7 eleven', 350],
  ['  big   shop 0.29 ', 'big shop', 29],
  ['car 999999.99', 'car', 99_999_999],
  ['coffee today 3', 'coffee', 300, TODAY],
  ['σήμερα καφές 3', 'καφές', 300, TODAY],
  ['coffee 3 Yesterday', 'coffee', 300, '2026-12-21'],
  ['χθες καφές 3', 'καφές', 300, '2026-12-21'],
  ['ΧΤΕΣ καφές 3', 'καφές', 300, '2026-12-21'],
  ['προχθές καφές 3', 'καφές', 300, '2026-12-20'],
  ['ΠΡΟΧΤΕΣ καφές 3', 'καφές', 300, '2026-12-20'],
  ['coffee 3 tuesday', 'coffee', 300, TODAY],
  ['coffee 3 Mon', 'coffee', 300, '2026-12-21'],
  ['coffee 3 wednesday', 'coffee', 300, '2026-12-16'],
  ['Δευτέρα καφές 3', 'καφές', 300, '2026-12-21'],
  ['ΤΡΙΤΗ καφές 3', 'καφές', 300, TODAY],
  ['τεταρτη καφές 3', 'καφές', 300, '2026-12-16'],
  ['Πέμπτη καφές 3', 'καφές', 300, '2026-12-17'],
  ['Παρασκευή καφές 3', 'καφές', 300, '2026-12-18'],
  ['Σάββατο καφές 3', 'καφές', 300, '2026-12-19'],
  ['Κυριακή καφές 3', 'καφές', 300, '2026-12-20'],
  ['rent 12/3 500', 'rent', 50_000, '2026-03-12'],
  ['rent 500 22/12', 'rent', 50_000, TODAY],
  ['rent 500 23/12', 'rent', 50_000, '2025-12-23'],
  ['rent 500 1/2/2025', 'rent', 50_000, '2025-02-01'],
  ['rent 500 29/2', 'rent', 50_000, '2024-02-29'],
];
for (const [text, note, cents, day = TODAY] of ok) {
  test(text, () => assert.deepEqual(parseEntry(text, TODAY), { note, cents, day }));
}

const bad = [
  '', 'coffee', '3', '3 eur', 'yesterday 3', 'coffee 0', 'coffee 0,00', 'coffee 3.505', 'coffee 1,000', 'coffee 1000000',
  'coffee -3', 'coffee 3 31/2', 'coffee 3 29/2/2026', 'coffee 3 1/13', 'coffee 3 0/1', 'coffee 12/3',
];
for (const text of bad) {
  test(`null: ${JSON.stringify(text)}`, () => assert.equal(parseEntry(text, TODAY), null));
}

test('words that only look like dates stay in the note', () => {
  assert.equal(parseEntry('sun cream 5', '2026-12-22')?.note, 'sun cream');
  assert.equal(parseEntry('constructor 5', '2026-12-22')?.note, 'constructor');
  assert.equal(parseEntry('1/3 coffee 5', '2026-12-22')?.day, '2026-03-01');
});
