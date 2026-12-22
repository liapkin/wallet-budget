import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mood, type MoodInput } from './mood.ts';

const base: MoodInput = { level: 'within', early: false, left: 10000, funPlanCents: 10000, current: true, hour: 12, month: '2026-07' };
const of = (o: Partial<MoodInput>) => mood({ ...base, ...o });

test('full result', () => assert.deepEqual(of({}), { sky: 'day', weather: 'sun', season: 'summer', pip: 'happy', purse: 4 }));

test('sky by hour; past months are always day', () => {
  for (const [hour, sky] of [[0, 'night'], [5, 'night'], [6, 'dawn'], [7, 'dawn'], [8, 'day'], [17, 'day'], [18, 'dusk'], [20, 'dusk'], [21, 'night'], [23, 'night']] as const) {
    assert.equal(of({ hour }).sky, sky, `${hour}`);
    assert.equal(of({ hour, current: false }).sky, 'day', `${hour} past`);
  }
});

test('weather and pip by level', () => {
  for (const [o, weather, pip] of [
    [{ level: 'within' }, 'sun', 'happy'],
    [{ level: 'none' }, 'sun', 'happy'],
    [{ level: 'funOver' }, 'cloud', 'calm'],
    [{ level: 'within', early: true }, 'cloud', 'calm'],
    [{ level: 'heading' }, 'overcast', 'worried'],
    [{ level: 'over' }, 'rain', 'worried'],
    [{ level: 'deficit' }, 'storm', 'sad'],
    [{ level: 'deficit', early: true }, 'storm', 'sad'],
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

test('purse by money left against the fun plan', () => {
  for (const [left, purse] of [[-2000, 0], [0, 0], [1, 1], [2500, 1], [2501, 2], [5000, 2], [5001, 3], [7500, 3], [7501, 4], [50000, 4]] as const) {
    assert.equal(of({ left }).purse, purse, `${left}`);
  }
  assert.equal(of({ funPlanCents: 0 }).purse, 0);
});

test('season by month', () => {
  const seasons = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];
  seasons.forEach((season, i) => assert.equal(of({ month: `2026-${String(i + 1).padStart(2, '0')}` }).season, season));
});
