import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoplanConfigError as check } from './autoplan-config.ts';

test('autoplan config: absent, refused and accepted months are fine; anything else is not', () => {
  const before = { core: { food: 100 }, fun: 0, sinking: 1, takeout: 2, kiosk: 3 };
  for (const ok of [undefined, { month: '2026-01', before: null }, { month: '2026-12', before }]) assert.equal(check(ok), undefined);
  for (const no of [null, 'x', {}, { month: '2026-13', before: null }, { month: '2026-01' }, { month: '2026-01', before: { ...before, fun: 1.5 } }, { month: '2026-01', before: { ...before, core: { food: -1 } } }]) assert.ok(check(no));
});
