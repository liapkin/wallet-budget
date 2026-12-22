import { test } from 'node:test';
import assert from 'node:assert/strict';
import { earnedMonths, VILLAGE_ITEMS } from './village.ts';

test('12 distinct items', () => assert.equal(new Set(VILLAGE_ITEMS).size, 12));

test('earned months: within and funOver only, joined with the stored ones, sorted, once each', () => {
  const judged = (['within', 'funOver', 'heading', 'over', 'deficit', 'none'] as const).map((level, i) => ({ month: `2026-0${6 - i}`, level }));
  assert.deepEqual(earnedMonths(['2026-06', '2026-01'], judged), ['2026-01', '2026-05', '2026-06']);
});

test('a month that turned bad stays earned', () => {
  assert.deepEqual(earnedMonths(['2026-02'], [{ month: '2026-02', level: 'over' }]), ['2026-02']);
});
