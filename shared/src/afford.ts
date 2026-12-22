import { beforePayday, type Forecast } from './forecast.ts';
import type { Config } from './types.ts';

export function afford(
  { cents, funLeftCents, forecast, sinkingPerMonthCents, investing }: {
    cents: number;
    funLeftCents: number;
    forecast: Forecast | null;
    sinkingPerMonthCents: number;
    investing: Pick<Config['investing'], 'grossReturn' | 'ter' | 'inflation'>;
  },
  years = 10,
) {
  const lowest = forecast ? Math.min(...beforePayday(forecast).map((d) => d.cents)) - cents : null;
  return {
    funLeftAfterCents: funLeftCents - cents,
    shortBeforePayday: lowest === null ? null : lowest < 0,
    lowestBeforePaydayCents: lowest,
    sinkingMonths: sinkingPerMonthCents ? Math.round((cents / sinkingPerMonthCents) * 10) / 10 : null,
    // in today's money
    investedCents: Math.round(cents * ((1 + investing.grossReturn - investing.ter) / (1 + investing.inflation)) ** years),
  };
}
