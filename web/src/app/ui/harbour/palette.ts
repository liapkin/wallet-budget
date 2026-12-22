/** The colours of the hour, the season and the weather. */
import type { Mood } from '../../../../../shared/src/mood.ts';
import { colour, mix, type Colour, type FrameBuffer } from './buffer';

/** 0 winter, 1 spring, 2 summer, 3 autumn. */
export type Season = 0 | 1 | 2 | 3;
/** 0 sunrise, 1 day, 2 dusk, 3 night. */
export type TimeOfDay = 0 | 1 | 2 | 3;
export type Clock = { season: Season; tod: TimeOfDay };

type Air = {
  top: string; mid: string; low: string; far: string; near: string; sea: string; tint: string; orb: string;
  /** How strongly the tint covers things. */
  ta: number;
  /** How lit the windows are. */
  lamp: number;
  star: number;
  /** Where the sun or moon stands, as a share of the view. */
  ox: number;
  oy: number;
};

const AIR: readonly Air[] = [
  { top: '#6f8fd0', mid: '#f0a8b4', low: '#ffe0a3', far: '#a58fc0', near: '#7d7bb0', sea: '#8793c8', tint: '#ffb59a', orb: '#fff0c0', ta: 0.14, lamp: 0.35, star: 0.12, ox: 0.2, oy: 0.66 },
  { top: '#4da3dc', mid: '#8fd0ea', low: '#dff3ec', far: '#8fbccc', near: '#6fa79a', sea: '#3f94b8', tint: '#ffffff', orb: '#fff6c8', ta: 0, lamp: 0, star: 0, ox: 0.76, oy: 0.2 },
  { top: '#38427f', mid: '#b0608a', low: '#ffab6b', far: '#8d5c8c', near: '#644a7c', sea: '#56508c', tint: '#6b3f7a', orb: '#ffd48a', ta: 0.27, lamp: 0.85, star: 0.3, ox: 0.82, oy: 0.6 },
  { top: '#0b1130', mid: '#1b2658', low: '#43437f', far: '#2a3064', near: '#1e2450', sea: '#161e4a', tint: '#141a46', orb: '#f4ecd2', ta: 0.52, lamp: 1, star: 1, ox: 0.76, oy: 0.17 },
];

const GREY: Partial<Record<Mood['weather'], { colour: string; night: string; k: number }>> = {
  overcast: { colour: '#9fb0bc', night: '#252b3a', k: 0.6 },
  rain: { colour: '#8496a8', night: '#1f2434', k: 0.68 },
  storm: { colour: '#4b5668', night: '#171b26', k: 0.78 },
};

/** The hour's sky, greyed when the month's weather is bad. */
export function airFor(tod: TimeOfDay, weather: Mood['weather']): Air {
  const air = AIR[tod]!;
  const grey = GREY[weather];
  if (!grey) return air;
  const to = colour(tod === 3 ? grey.night : grey.colour);
  const dull = (hex: string, k = grey.k) => {
    const c = mix(colour(hex), to, k);
    return '#' + [c & 255, (c >> 8) & 255, (c >> 16) & 255].map((v) => v.toString(16).padStart(2, '0')).join('');
  };
  return {
    ...air,
    top: dull(air.top), mid: dull(air.mid), low: dull(air.low), far: dull(air.far), near: dull(air.near), sea: dull(air.sea, grey.k * 0.7),
    tint: tod === 3 ? air.tint : '#4a566e',
    ta: tod === 3 ? air.ta : Math.min(0.45, air.ta + grey.k * 0.28),
    lamp: Math.max(air.lamp, weather === 'storm' ? 0.6 : 0.3),
    star: 0,
  };
}

const athens = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', month: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });

/** What the real clock in Athens says; sunrise and dusk move with the season. */
export function athensClock(at = new Date()): Clock {
  const p = Object.fromEntries(athens.formatToParts(at).map((part) => [part.type, Number(part.value)]));
  const season = Math.floor((p['month']! % 12) / 3) as Season;
  const hour = p['hour']! + p['minute']! / 60;
  const rise = [7, 6, 5.5, 6.5][season]!;
  const set = [16.5, 19, 20, 18][season]!;
  const tod: TimeOfDay = hour >= rise && hour < rise + 2 ? 0 : hour >= rise + 2 && hour < set ? 1 : hour >= set && hour < set + 2 ? 2 : 3;
  return { season, tod };
}

/** What every part of the picture needs to draw one frame. */
export type Frame = Clock & {
  f: FrameBuffer;
  air: Air;
  weather: Mood['weather'];
  /** World row of the quay. */
  sea: number;
  /** Seconds since the scene began. */
  t: number;
  /** A scenery colour, under the light of the hour; `k` scales how much it takes of it. */
  tint: (hex: string, k?: number) => Colour;
};

export function frame(f: FrameBuffer, clock: Clock, weather: Mood['weather'], sea: number, t: number): Frame {
  const air = airFor(clock.tod, weather);
  const wash = colour(air.tint);
  return { ...clock, f, air, weather, sea, t, tint: (hex, k = 1) => mix(colour(hex), wash, air.ta * k) };
}

export const WHITE = colour('#ffffff');
/** The colour of shadows. */
export const SHADE = colour('#241f52');
