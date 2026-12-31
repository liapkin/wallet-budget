import { test } from 'node:test';
import assert from 'node:assert/strict';
import { challengeStatus, firstMonday, type Payment } from './challenge.ts';

const add = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
/** `counts` orders in each week from Monday 2026-01-05, 1000 cents each. */
const orders = (counts: number[]): Payment[] => counts.flatMap((n, w) => Array.from({ length: n }, (_, i) => ({ day: add('2026-01-05', w * 7 + (i % 7)), cents: 1000 })));
const EIGHT = [4, 4, 4, 4, 4, 4, 4, 4]; // the eight weeks before Monday 2026-03-02

test('firstMonday: a Monday starts today, any other day waits for the next one', () => {
  assert.deepEqual(['2026-03-02', '2026-03-03', '2026-03-08'].map(firstMonday), ['2026-03-02', '2026-03-09', '2026-03-09']);
});

test('the target is one order below the middle of the last eight weeks, and never below one', () => {
  assert.equal(challengeStatus(orders(EIGHT), '2026-03-02', '2026-03-02').weeks[0]!.target, 3);
  assert.equal(challengeStatus(orders([1, 1, 1, 1, 1, 1, 1, 1]), '2026-03-02', '2026-03-02').weeks[0]!.target, 1);
  assert.equal(challengeStatus([], '2026-03-02', '2026-03-02').weeks[0]!.target, 1);
});

test('weeks before the first record are not counted as weeks without orders', () => {
  const late = orders([0, 0, 0, 0, 0, 0, 6, 6]);
  assert.equal(challengeStatus(late, '2026-03-02', '2026-03-02').weeks[0]!.target, 5);
});

test('a finished week is won at the target or below; the running week is open until it is over the target', () => {
  const run = (counts: number[], today: string) => challengeStatus(orders([...EIGHT, ...counts]), '2026-03-02', today).weeks.map((w) => w.won);
  assert.deepEqual(run([3, 4], '2026-03-16'), [true, false, null]);
  assert.deepEqual(run([3, 3], '2026-03-15'), [true, null]);
  assert.deepEqual(run([3, 4], '2026-03-15'), [true, false]);
});

test('wins, the streak and what the won weeks kept', () => {
  const s = challengeStatus(orders([...EIGHT, 2, 5, 3, 1]), '2026-03-02', '2026-03-30');
  assert.deepEqual([s.wins, s.streak, s.savedCents], [3, 2, 2000 + 1000 + 3000]);
  // an open week neither adds to the streak nor ends it; a week already lost ends it
  assert.equal(challengeStatus(orders([...EIGHT, 2, 0]), '2026-03-02', '2026-03-10').streak, 1);
  assert.equal(challengeStatus(orders([...EIGHT, 2, 5]), '2026-03-02', '2026-03-15').streak, 0);
});

test('before it starts there are no weeks', () => {
  assert.deepEqual(challengeStatus(orders(EIGHT), '2026-03-02', '2026-03-01'), { weeks: [], wins: 0, streak: 0, savedCents: 0 });
});
