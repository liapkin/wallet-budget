export type MoodInput = { funCents: number; funPlanCents: number; funProjectedCents: number | null; day: number; current: boolean; hour: number; month: string };
export type Mood = {
  sky: 'dawn' | 'day' | 'dusk' | 'night';
  weather: 'sun' | 'cloud' | 'overcast' | 'rain' | 'storm';
  season: 'winter' | 'spring' | 'summer' | 'autumn';
  pip: 'happy' | 'calm' | 'worried' | 'sad' | 'asleep';
  purse: 0 | 1 | 2 | 3 | 4;
};

const PIP = { sun: 'happy', cloud: 'calm', overcast: 'worried', rain: 'worried', storm: 'sad' } as const;
const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;

function weatherOf({ funCents: spent, funPlanCents: plan, funProjectedCents, day, current }: MoodInput): Mood['weather'] {
  if (spent > plan) return 'storm';
  if (plan <= 0) return 'sun';
  const x = (funProjectedCents ?? spent) * 100;
  const w = x <= plan * 90 ? 'sun' : x <= plan * 100 ? 'cloud' : x <= plan * 115 ? 'overcast' : 'rain';
  // a projection from a few days is too noisy to frown about
  return current && day <= 5 && w !== 'sun' ? 'cloud' : w;
}

function purseOf(spent: number, plan: number): Mood['purse'] {
  const left = plan - spent;
  if (plan <= 0 || left <= 0) return 0;
  return left * 4 <= plan ? 1 : left * 2 <= plan ? 2 : left * 4 <= plan * 3 ? 3 : 4;
}

export function mood(input: MoodInput): Mood {
  const { current, hour } = input;
  const weather = weatherOf(input);
  return {
    sky: !current || (hour >= 8 && hour < 18) ? 'day' : hour >= 6 && hour < 8 ? 'dawn' : hour >= 18 && hour < 21 ? 'dusk' : 'night',
    weather,
    season: SEASONS[Math.floor((Number(input.month.slice(5)) % 12) / 3)]!,
    pip: current && (hour >= 22 || hour < 6) ? 'asleep' : PIP[weather],
    purse: purseOf(input.funCents, input.funPlanCents),
  };
}
