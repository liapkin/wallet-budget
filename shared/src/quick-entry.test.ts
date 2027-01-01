import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEntry, parseSpoken } from './quick-entry.ts';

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

const Y = '2026-12-21';
const said: [string, ...[string, number, string?][]][] = [
  ['Twelve euros souvlaki.', ['souvlaki', 1200]],
  ['I spent 12 euros on souvlaki yesterday.', ['souvlaki', 1200, Y]],
  ['Δώδεκα ευρώ σουβλάκια.', ['σουβλάκια', 1200]],
  ['Έδωσα 50 ευρώ για βενζίνη χθες.', ['βενζίνη', 5000, Y]],
  ['Laiki 25, coffee 3, kiosk 5.', ['Laiki', 2500], ['coffee', 300], ['kiosk', 500]],
  ['Laiki 25 coffee 3 kiosk 5', ['Laiki', 2500], ['coffee', 300], ['kiosk', 500]],
  ['25 laiki 3 coffee 5 kiosk', ['laiki', 2500], ['coffee', 300], ['kiosk', 500]],
  ['λαϊκή είκοσι πέντε, καφές τρία και περίπτερο πέντε', ['λαϊκή', 2500], ['καφές', 300], ['περίπτερο', 500]],
  ['bread and milk 5 and coffee 3', ['bread and milk', 500], ['coffee', 300]],
  ['Coffee three fifty', ['Coffee', 350]],
  ['Coffee 3 euros 50', ['Coffee', 350]],
  ['Coffee 3 euros and 50 cents', ['Coffee', 350]],
  ['καφές 3 ευρώ και 50 λεπτά', ['καφές', 350]],
  ['καφές τρία και μισό', ['καφές', 350]],
  ['καφές δυόμισι ευρώ', ['καφές', 250]],
  ['water 50 cents', ['water', 50]],
  ['coffee 3 euros 50 fuel', ['coffee', 300], ['fuel', 5000]],
  ['2 coffees 5 euros', ['2 coffees', 500]],
  ['5 euros 2 coffees', ['2 coffees', 500]],
  ['coffee 3 euros 2 breads 5 euros', ['coffee', 300], ['2 breads', 500]],
  ['2 coffees 5', ['2 coffees', 500]],
  ['one hundred and twenty five euros cleaner', ['cleaner', 12500]],
  ['εκατόν είκοσι ευρώ γυμναστήριο', ['γυμναστήριο', 12000]],
  ['Rent €1,200.', ['Rent', 120000]],
  ['Coffee €3.50.', ['Coffee', 350]],
  ['Σουβλάκι, 12,50 ευρώ.', ['Σουβλάκι', 1250]],
  ['Yesterday laiki 25, coffee 3', ['laiki', 2500, Y], ['coffee', 300, Y]],
  ['Coffee 3, kiosk 5 yesterday', ['Coffee', 300], ['kiosk', 500, Y]],
  ['Coffee 3, yesterday.', ['Coffee', 300, Y]],
  ['Twelve euros', ['', 1200]],
  ['bread for the dog 4 cash', ['bread for the dog', 400]],
  ['hello there'],
  [''],
];
for (const [text, ...want] of said) {
  test(`said: ${JSON.stringify(text)}`, () =>
    assert.deepEqual(parseSpoken(text, TODAY), want.map(([note, cents, day = TODAY]) => ({ note, cents, day }))));
}
