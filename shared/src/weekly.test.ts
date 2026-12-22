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
  assert.deepEqual(weeklyText({ budget: 'within', billsDue: 1, notices: 1 }), {
    title: 'Your week', body: "You're within budget. 1 bill due this week. Pip has 1 thing to show you.",
  });
  assert.equal(weeklyText({ budget: 'heading', billsDue: 2, notices: 3 }).body, 'On track to go over budget. 2 bills due this week. Pip has 3 things to show you.');
  for (const [budget, text] of [
    ['funOver', 'Within budget, but fun money is over. '],
    ['over', "You're over budget. "],
    ['deficit', 'This month costs more than you earn. '],
    ['none', ''],
  ] as const) {
    assert.equal(weeklyText({ budget, billsDue: 0, notices: 0 }).body, `${text}No bills due this week.`);
  }
});
