import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mood, type MoodInput } from './mood.ts';

const base: MoodInput = { funCents: 0, funPlanCents: 10000, funProjectedCents: null, day: 15, current: true, hour: 12, month: '2026-07' };
const of = (o: Partial<MoodInput>) => mood({ ...base, ...o });

test('full result', () => assert.deepEqual(of({}), { sky: 'day', weather: 'sun', season: 'summer', pip: 'happy', purse: 4 }));

test('sky by hour; past months are always day', () => {
  for (const [hour, sky] of [[0, 'night'], [5, 'night'], [6, 'dawn'], [7, 'dawn'], [8, 'day'], [17, 'day'], [18, 'dusk'], [20, 'dusk'], [21, 'night'], [23, 'night']] as const) {
    assert.equal(of({ hour }).sky, sky, `${hour}`);
    assert.equal(of({ hour, current: false }).sky, 'day', `${hour} past`);
  }
});

test('weather and pip by ratio', () => {
  for (const [o, weather, pip] of [
    [{ funCents: 9000 }, 'sun', 'happy'],
    [{ funCents: 9001 }, 'cloud', 'calm'],
    [{ funCents: 10000 }, 'cloud', 'calm'],
    [{ funProjectedCents: 10001 }, 'overcast', 'worried'],
    [{ funProjectedCents: 11500 }, 'overcast', 'worried'],
    [{ funProjectedCents: 11501 }, 'rain', 'worried'],
    [{ funProjectedCents: 0, funCents: 9500 }, 'sun', 'happy'],
    [{ funCents: 10001 }, 'storm', 'sad'],
    [{ funCents: 10001, funProjectedCents: 5000 }, 'storm', 'sad'],
    // first five days of the running month are not judged harshly
    [{ day: 5, funProjectedCents: 20000 }, 'cloud', 'calm'],
    [{ day: 6, funProjectedCents: 20000 }, 'rain', 'worried'],
    [{ day: 5, funProjectedCents: 9000 }, 'sun', 'happy'],
    [{ day: 5, funCents: 10001 }, 'storm', 'sad'],
    [{ day: 5, current: false, funProjectedCents: 20000 }, 'rain', 'worried'],
    [{ funPlanCents: 0 }, 'sun', 'happy'],
    [{ funPlanCents: 0, funCents: 1 }, 'storm', 'sad'],
  ] as const) {
    const m = of(o);
    assert.deepEqual([m.weather, m.pip], [weather, pip], JSON.stringify(o));
  }
});

test('pip sleeps at night in the running month only', () => {
  for (const [hour, asleep] of [[21, false], [22, true], [0, true], [5, true], [6, false]] as const) {
    assert.equal(of({ hour }).pip === 'asleep', asleep, `${hour}`);
    assert.equal(of({ hour, current: false }).pip, 'happy', `${hour} past`);
  }
});

test('purse by share of fun left', () => {
  for (const [funCents, purse] of [[12000, 0], [10000, 0], [9999, 1], [7500, 1], [7499, 2], [5000, 2], [4999, 3], [2500, 3], [2499, 4], [-100, 4]] as const) {
    assert.equal(of({ funCents }).purse, purse, `${funCents}`);
  }
  assert.equal(of({ funPlanCents: 0 }).purse, 0);
});

test('season by month', () => {
  const seasons = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];
  seasons.forEach((season, i) => assert.equal(of({ month: `2026-${String(i + 1).padStart(2, '0')}` }).season, season));
});
