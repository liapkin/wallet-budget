import { monthStatus, monthVerdict, type Level, type Linked } from './budget.ts';
import type { Config } from './types.ts';

export type Look = 'good' | 'tight' | 'over' | 'red';

/** `month` is the calendar month the house stands for, 'YYYY-MM'. */
export type HarbourSlot =
  | { month: string; look: Look | 'empty' }
  | { month: string; look: 'site'; level: Look; day: number; days: number };

export type HarbourData = {
  spend: Record<string, Record<string, { cents: number }>>;
  income: Record<string, number>;
  linked?: Record<string, Linked>;
  big?: Record<string, Record<string, number>>;
};

const LOOK: Record<Level, Look> = { within: 'good', funOver: 'tight', heading: 'tight', none: 'tight', over: 'over', deficit: 'red' };

/**
 * Twelve houses, January to December: each shows its most recent calendar month up to `today` ('YYYY-MM-DD').
 * Nothing is stored, so correcting an old month's records changes its house.
 */
export function harbourMonths(cfg: Config, data: HarbourData, actuals: Record<string, Record<string, number>>, today: string): HarbourSlot[] {
  const year = Number(today.slice(0, 4));
  const current = today.slice(0, 7);
  const from = cfg.wallet.completeFrom ?? '';
  return Array.from({ length: 12 }, (_, i): HarbourSlot => {
    const number = String(i + 1).padStart(2, '0');
    const month = `${i + 1 > Number(current.slice(5)) ? year - 1 : year}-${number}`;
    const running = month === current;
    if (!running && (month < from || (!data.spend[month] && !data.income[month]))) return { month, look: 'empty' };

    const spend = Object.fromEntries(Object.entries(data.spend[month] ?? {}).map(([group, cell]) => [group, cell.cents]));
    const status = monthStatus(cfg, spend, actuals[month] ?? {}, data.linked?.[month], data.income[month], data.big?.[month]);
    const days = new Date(Date.UTC(Number(month.slice(0, 4)), i + 1, 0)).getUTCDate();
    const day = running ? Number(today.slice(8)) : days;
    const look = LOOK[monthVerdict(cfg, status, { day, total: days, current: running }).level];
    return running ? { month, look: 'site', level: look, day, days } : { month, look };
  });
}
