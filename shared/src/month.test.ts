import { test } from 'node:test';
import assert from 'node:assert/strict';
import { athensMonth, athensLocalToUtc, athensDay, recordMonth } from './month.ts';
import type { Config } from './types.ts';

test('Athens month boundary', () => {
  assert.equal(athensMonth('2026-07-31T22:30:00Z'), '2026-08');
  assert.equal(athensMonth('2026-07-31T20:30:00Z'), '2026-07');
  assert.equal(athensMonth('2026-12-31T21:30:00Z'), '2026-12');
  assert.equal(athensMonth('2026-12-31T22:30:00Z'), '2027-01');
});

test('Athens local to UTC conversion', () => {
  // Summer: UTC+3
  assert.equal(athensLocalToUtc(2026, 9, 30, 21, 16, 12), '2026-09-30T18:16:12.000Z');
  // Winter: UTC+2
  assert.equal(athensLocalToUtc(2026, 1, 15, 3, 0, 0), '2026-01-15T01:00:00.000Z');
  // Round-trip: converted time should map back to Sep month
  assert.equal(athensMonth(athensLocalToUtc(2026, 9, 30, 21, 16, 12)), '2026-09');
});

test('athensDay', () => {
  assert.equal(athensDay('2026-07-31T22:30:00Z'), '2026-08-01');
  assert.equal(athensDay('2026-07-31T20:30:00Z'), '2026-07-31');
  assert.match(athensDay(), /^\d{4}-\d{2}-\d{2}$/);
});

test('salary advance near month end counts for the next month', () => {
  const cfg = { income: { advanceKeywords: ['advance'] } } as unknown as Config;
  const m = (dateUtc: string, note = 'PAY ADVANCE', type: 'Income' | 'Expenses' = 'Income') => recordMonth({ type, note, dateUtc }, cfg);
  assert.equal(m('2026-09-30T09:00:00Z'), '2026-10');
  assert.equal(m('2026-12-31T09:00:00Z'), '2027-01');
  assert.equal(m('2026-10-02T09:00:00Z'), '2026-10');
  assert.equal(m('2026-10-13T09:00:00Z', 'SALARY'), '2026-10');
  assert.equal(m('2026-09-30T09:00:00Z', 'SALARY'), '2026-09');
  assert.equal(m('2026-09-30T09:00:00Z', 'PAY ADVANCE', 'Expenses'), '2026-09');
  assert.equal(recordMonth({ type: 'Income', note: 'advance', dateUtc: '2026-09-30T09:00:00Z' }, { income: {} } as Config), '2026-09');
});
