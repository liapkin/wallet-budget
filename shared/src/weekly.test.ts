import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextWeeklyAt, weeklyDue, weeklyText } from './weekly.ts';

const next: [string, string, string][] = [
  ['midweek', '2026-12-22T12:00:00Z', '2026-12-27T16:00:00.000Z'],
  ['just before', '2026-12-27T15:59:59.999Z', '2026-12-27T16:00:00.000Z'],
  ['exactly 18:00 moves a week', '2026-12-27T16:00:00.000Z', '2027-01-03T16:00:00.000Z'],
  ['Sunday evening UTC already Monday in Athens', '2026-12-27T23:00:00Z', '2027-01-03T16:00:00.000Z'],
  ['before spring forward', '2026-03-22T16:00:00Z', '2026-03-29T15:00:00.000Z'],
  ['after spring forward', '2026-03-29T15:00:00Z', '2026-04-05T15:00:00.000Z'],
  ['before fall back', '2026-10-18T15:00:00Z', '2026-10-25T16:00:00.000Z'],
  ['after fall back', '2026-10-25T16:00:00Z', '2026-11-01T16:00:00.000Z'],
];
for (const [name, now, expected] of next) {
  test(`next: ${name}`, () => assert.equal(new Date(nextWeeklyAt(now)).toISOString(), expected));
}

const due: [string, string, string, boolean][] = [
  ['exactly 18:00', '2026-12-27T15:00:00Z', '2026-12-27T16:00:00Z', true],
  ['since is exactly 18:00', '2026-12-27T16:00:00Z', '2026-12-27T17:00:00Z', false],
  ['not yet', '2026-12-27T15:00:00Z', '2026-12-27T15:59:00Z', false],
  ['12 hours late', '2026-12-20T17:00:00Z', '2026-12-28T04:00:00Z', true],
  ['over 12 hours late', '2026-12-20T17:00:00Z', '2026-12-28T04:00:01Z', false],
  ['spring forward Sunday', '2026-03-29T14:59:00Z', '2026-03-29T15:00:00Z', true],
  ['fall back Sunday, 15:00Z is only 17:00', '2026-10-25T14:00:00Z', '2026-10-25T15:00:00Z', false],
];
for (const [name, since, now, expected] of due) {
  test(`due: ${name}`, () => assert.equal(weeklyDue(since, now), expected));
}

test('text', () => {
  assert.deepEqual(weeklyText({ fun: 'ok', billsDue: 1, notices: 1 }), {
    title: 'Your week', body: 'Fun money is on track. 1 bill due this week. Pip has 1 thing to show you.',
  });
  assert.equal(weeklyText({ fun: 'tight', billsDue: 2, notices: 3 }).body, 'Fun money is running fast. 2 bills due this week. Pip has 3 things to show you.');
  assert.equal(weeklyText({ fun: 'over', billsDue: 0, notices: 0 }).body, 'Fun money is used up. No bills due this week.');
  assert.equal(weeklyText({ fun: 'none', billsDue: 0, notices: 0 }).body, 'No bills due this week.');
});
