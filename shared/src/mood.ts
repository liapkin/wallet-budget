import type { Level } from './budget.ts';

export type MoodInput = { level: Level; early: boolean; left: number; funPlanCents: number; current: boolean; hour: number; month: string };
export type Mood = {
  sky: 'dawn' | 'day' | 'dusk' | 'night';
  weather: 'sun' | 'cloud' | 'overcast' | 'rain' | 'storm';
  season: 'winter' | 'spring' | 'summer' | 'autumn';
  pip: 'happy' | 'calm' | 'worried' | 'sad' | 'asleep';
  purse: 0 | 1 | 2 | 3 | 4;
};

const PIP = { sun: 'happy', cloud: 'calm', overcast: 'worried', rain: 'worried', storm: 'sad' } as const;
const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;

const WEATHER = { within: 'sun', none: 'sun', funOver: 'cloud', heading: 'overcast', over: 'rain', deficit: 'storm' } as const;

// money left in the whole budget, measured in fun plans
function purseOf(left: number, plan: number): Mood['purse'] {
  if (plan <= 0 || left <= 0) return 0;
  return left * 4 <= plan ? 1 : left * 2 <= plan ? 2 : left * 4 <= plan * 3 ? 3 : 4;
}

export function mood(input: MoodInput): Mood {
  const { current, hour } = input;
  const weather = input.early && WEATHER[input.level] === 'sun' ? 'cloud' : WEATHER[input.level];
  return {
    sky: !current || (hour >= 8 && hour < 18) ? 'day' : hour >= 6 && hour < 8 ? 'dawn' : hour >= 18 && hour < 21 ? 'dusk' : 'night',
    weather,
    season: SEASONS[Math.floor((Number(input.month.slice(5)) % 12) / 3)]!,
    pip: current && (hour >= 22 || hour < 6) ? 'asleep' : PIP[weather],
    purse: purseOf(input.left, input.funPlanCents),
  };
}
