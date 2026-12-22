import type { Forecast } from './forecast.ts';
import type { Transfer } from './insights.ts';
import { daysBetween } from './recurring.ts';

export type PaydayPlan = {
  paidOn: string | null;
  nextPayday: string | null;
  billsCents: number;
  bills: Forecast['events'];
  everydayCents: number;
  transfers: (Transfer & { wantedCents: number })[];
  leftCents: number;
  shortCents: number;
};

/** Where the payroll balance goes until the next pay: bills, everyday spending, last month's transfers, the rest. */
export function paydayPlan({ today, balanceCents, forecast, salaries, transfers, done }: {
  today: string;
  balanceCents: number;
  forecast: Pick<Forecast, 'events' | 'days' | 'perDayCents' | 'nextPayday'>;
  salaries: { day: string; cents: number }[];
  transfers: Transfer[];
  done: string[];
}): PaydayPlan {
  const { events, days, perDayCents, nextPayday } = forecast;
  const paidOn = salaries.map((s) => s.day).filter((day) => day <= today && daysBetween(day, today) <= 5).sort().at(-1) ?? null;
  const until = nextPayday ? daysBetween(today, nextPayday) : Math.min(30, days.length - 1);
  const bills = events.filter((e) => e.kind !== 'income' && (nextPayday ? e.day < nextPayday : daysBetween(today, e.day) <= until));
  const billsCents = bills.reduce((sum, e) => sum - e.cents, 0);
  const everydayCents = perDayCents * until;
  let left = balanceCents - billsCents - everydayCents;
  const shortCents = Math.max(0, -left);
  left = Math.max(0, left);
  const moves = transfers.filter((t) => !done.includes(t.key)).map((t) => {
    const cents = Math.min(t.cents, left);
    left -= cents;
    return { ...t, wantedCents: t.cents, cents };
  });
  return { paidOn, nextPayday, billsCents, bills, everydayCents, transfers: moves, leftCents: left, shortCents };
}
