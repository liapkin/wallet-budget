/** The twelve lots: a house, a building site or an empty plot, each with its terrace. */
import type { Look } from '../../../../../shared/src/harbour.ts';
import { clamp, colour, mix, rnd, type Colour } from './buffer';
import { text } from './font';
import type { Spot } from './layout';
import { SHADE, WHITE, type Frame } from './palette';

export type Glow = { x: number; y: number; radius: number; colour: string; strength: number };

export type Lot = Spot & {
  look: Look | 'empty';
  /** 0..1 while the month runs, else null. */
  progress: number | null;
  /** Windows woken by Pip passing, 0..1. */
  lit: number;
  /** 0..1 bounce after a change of look. */
  pop: number;
};

const LEVEL: Record<Look, 0 | 1 | 2 | 3> = { good: 0, tight: 1, over: 2, red: 3 };
const FACE = ['#cf4f3c', '#e59f3b', '#3d9089', '#e7cda2', '#c96285', '#4f7dbb', '#8aad54', '#de7a3b'];
const ROOF = ['#8c3b45', '#2f5f73', '#a3502f', '#5a4684'];
const DOOR = ['#2f6f6a', '#8c3b45', '#31508c', '#9c5a2c'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const WIDTH = 33;

/** Width of a roof at each row, one shape per house style, as an inset from both sides. */
const INSET: readonly ((y: number) => number)[] = [
  (y) => Math.floor(y / 3) * 3,
  (y) => y,
  (y) => (y < 9 ? Math.floor(y / 2) : 99),
  (y) => (y < 5 ? y : y < 11 ? 5 + Math.floor((y - 5) / 3) : 7 + (y - 11) * 2),
];

/** The ground a lot stands on. */
export const base = (lot: Spot, sea: number) => sea - 6 - lot.e;

/** The wall colour of a look: brighter the better the month went. */
function wall(frame: Frame, index: number, level: number): Colour {
  const own = colour(FACE[(index * 3) % 8]!);
  const faded = level === 0 ? own : mix(own, colour(['', '#b8a893', '#77799c', '#5b6288'][level]!), [0, 0.3, 0.55, 0.78][level]!);
  return mix(faded, colour(frame.air.tint), frame.air.ta * (level === 0 ? 0.7 : 1));
}

export function house(frame: Frame, lot: Lot, index: number, glows: Glow[]): void {
  const { f, air, season, t, tint } = frame;
  const level = LEVEL[lot.look as Look];
  const floor = base(lot, frame.sea);
  const c = wall(frame, index, level);
  const hi = mix(c, colour('#fff0c4'), 0.28);
  const lo = mix(c, SHADE, 0.3);
  const trim = mix(tint('#fff0d2'), c, level > 1 ? 0.45 : 0.08);
  const lean = level === 2 ? (index % 2 ? 0.075 : -0.075) : 0;
  const drop = lot.pop < 1 ? Math.round((1 - lot.pop) ** 2 * -9 + Math.sin(lot.pop * 9) * (1 - lot.pop) * 4) : 0;
  /** A rectangle measured from the house's bottom left corner, following its lean. */
  const r = (a: number, b: number, width: number, height: number, q: Colour) => {
    const bottom = floor + drop;
    if (!lean) return f.r(lot.x + a, bottom - b - height, width, height, q);
    for (let y = b; y < b + height; y++) f.r(lot.x + a + Math.round(y * lean), bottom - y - 1, width, 1, q);
  };

  // chimney and its smoke
  r(24, lot.h, 5, 17, lo);
  r(23, lot.h + 17, 7, 2, trim);
  if (level < 2) {
    for (let k = 0; k < 4; k++) {
      const q = (t * 0.22 + k / 4 + rnd(index)) % 1;
      const x = lot.x + 26 + Math.round(q * 7 + Math.sin(q * 6 + index) * 2);
      f.disc(x, floor - lot.h - 21 - Math.round(q * 19), 1 + Math.round(q * 2), mix(WHITE, colour(air.mid), 0.25 + q * 0.6));
    }
  }

  // walls with their brick flecks
  r(0, 0, WIDTH, lot.h, c);
  r(0, 0, 2, lot.h, hi);
  r(WIDTH - 5, 0, 5, lot.h, lo);
  for (let k = 0; k < 26; k++) {
    const x = 2 + Math.floor(rnd(k + index * 40) * 25);
    const y = 2 + Math.floor(rnd(k + index * 40 + 7) * (lot.h - 4));
    r(x, y, 3, 1, k % 3 ? mix(c, lo, 0.5) : mix(c, hi, 0.5));
  }
  r(0, 0, WIDTH, 3, mix(lo, c, 0.3));

  // roof
  const style = index % 4;
  const roof = level === 0 ? tint(ROOF[style]!) : mix(tint('#565a86'), c, 0.25);
  let ridge = { a: -2, y: 0, width: WIDTH + 4 };
  for (let y = 0; y < 22; y++) {
    const inset = INSET[style]!(y);
    const width = WIDTH + 4 - inset * 2;
    if (width < 1) break;
    const a = -2 + inset;
    r(a, lot.h + y, width, 1, y % 3 === 2 ? mix(roof, SHADE, 0.25) : roof);
    r(a, lot.h + y, 2, 1, season === 0 ? tint('#ffffff', 0.5) : trim);
    r(a + width - 2, lot.h + y, 2, 1, season === 0 ? tint('#dfe6ff', 0.6) : trim);
    ridge = { a, y, width };
  }
  if (season === 0) {
    r(ridge.a, lot.h + ridge.y + 1, ridge.width, 1, tint('#ffffff', 0.4));
    r(-2, lot.h, WIDTH + 4, 1, tint('#dfe6ff', 0.6));
  }
  r(-2, lot.h - 2, WIDTH + 4, 2, trim);

  windows(frame, lot, index, level, { r, c, trim, floor, lean }, glows);
  door(frame, index, level, r, trim);
  if (level === 0) flowerBed(r, tint);
  if (level > 1) neglect(frame, lot, index, level, r);
  if (level > 1 && air.lamp > 0.4) fireflies(frame, lot, index, level, glows);
  // a little cloud of dust over a house in the red that nobody has woken
  if (level === 3 && lot.lit < 0.4) {
    const q = (t * 0.35 + rnd(index)) % 1;
    const x = lot.x + 34 + Math.round(q * 6);
    const y = floor - lot.h - 4 - Math.round(q * 12);
    const puff = mix(WHITE, colour(air.mid), q);
    f.r(x, y, 3, 1, puff);
    f.r(x + 1, y + 1, 1, 1, puff);
    f.r(x, y + 2, 3, 1, puff);
  }
}

type Rect = (a: number, b: number, width: number, height: number, c: Colour) => void;

function windows(
  frame: Frame, lot: Lot, index: number, level: number,
  { r, c, trim, floor, lean }: { r: Rect; c: Colour; trim: Colour; floor: number; lean: number }, glows: Glow[],
): void {
  const { air, season, t, tint } = frame;
  const rows = Math.floor((lot.h - 20) / 13);
  // a leaning house keeps a single light on
  const only = Math.floor(rnd(index + 7) * rows * 3);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < 3; column++) {
      const id = row * 3 + column;
      const a = 4 + column * 9;
      const b = lot.h - 14 - row * 13;
      const on = level === 0 ? 1 : level === 1 ? Number(rnd(id + index * 9) > 0.45) : level === 2 ? Number(id === only) : 0;
      const woken = clamp(lot.lit * 1.7 - rnd(id + index) * 0.7, 0, 1);
      const flicker = level === 2 ? 0.8 + Math.sin(t * 9 + index) * 0.2 : 1;
      const shine = air.lamp * Math.max(on * flicker, woken);
      r(a - 1, b - 1, 8, 11, trim);
      const glass = mix(tint('#4e6d9e'), colour('#bfe6f2'), (1 - air.lamp) * 0.55);
      r(a, b, 6, 9, mix(level === 3 ? mix(glass, SHADE, 0.4) : glass, colour('#ffb347'), shine));
      r(a, b + 4, 6, 5, mix(mix(glass, WHITE, 0.12), colour('#ffe08f'), shine));
      r(a + 3, b, 1, 9, trim);
      r(a, b + 4, 6, 1, trim);
      if (shine > 0.2) glows.push({ x: lot.x + a + 3 + lean * b, y: floor - b - 4, radius: level === 2 ? 14 : 11, colour: '#ff9a3c', strength: shine * 0.42 });
      // boards across the windows
      if (level === 3 && rnd(id + index * 3) > 0.35) {
        for (let k = 0; k < 9; k++) r(a - 1 + k, Math.trunc(b + (id % 2 ? k : 8 - k) * 0.6 + 1), 1, 2, tint('#8a6c5c'));
      }
      // window box under the top floor
      if (level === 0 && row === rows - 1) {
        const bloom = ['#ff7f9d', '#ffe08a', '#ffffff', '#ff9a4a'];
        r(a - 1, b - 3, 8, 2, tint('#7a4632'));
        for (let k = 0; k < 4; k++) r(a - 1 + k * 2, b - 1, 1, 1, tint(season === 0 ? '#d23c48' : bloom[(k + index) % 4]!, 0.6));
        r(a, b - 2, 6, 1, tint('#5fa052'));
      }
    }
  }
}

function door(frame: Frame, index: number, level: number, r: Rect, trim: Colour): void {
  const { air, tint } = frame;
  r(12, 0, 9, 14, trim);
  r(13, 0, 7, 13, level > 1 ? tint('#494a70') : tint(DOOR[index % 4]!));
  r(18, 6, 1, 1, colour('#ffd278'));
  if (level < 2) {
    r(14, 9, 5, 3, mix(tint('#5d7ca8'), colour('#ffd278'), air.lamp));
    r(11, 14, 11, 2, mix(tint('#d9563f'), trim, 0.1));
  }
}

function flowerBed(r: Rect, tint: Frame['tint']): void {
  const bloom = ['#ff7f9d', '#ffe08a', '#ffffff'];
  for (let k = 0; k < 5; k++) {
    const a = -3 + (k % 2) * 3 + (k > 1 ? 24 + k * 2 : 0);
    r(a, 0, 1, 2 + (k % 2), tint('#4d9148'));
    r(a, 2 + (k % 2), 1, 1, tint(bloom[k % 3]!, 0.5));
  }
}

/** Ivy, and on a leaning house a patch and washing on the line. */
function neglect(frame: Frame, lot: Lot, index: number, level: number, r: Rect): void {
  const { t, tint } = frame;
  for (let k = 0; k < 44; k++) {
    const y = Math.floor(rnd(k + index * 3) ** 1.6 * lot.h * 0.75);
    r(Math.floor(rnd(k + index + 50) * (9 - y * 0.12)) - 1, y, 2, 1, tint(k % 3 ? '#4f8a62' : '#79ad72'));
  }
  if (level !== 2) return;
  r(20, 22, 9, 5, tint('#a07a5c'));
  r(21, 23, 7, 3, tint('#b98f6a'));
  const washing = ['#efe0c0', '#86b0de', '#e294a5'];
  for (let k = 0; k < 3; k++) r(4 + k * 6, 14 - (k === 1 ? 1 : 0) - Math.round(Math.sin(t * 2 + k) * 0.5), 4, 5, tint(washing[k]!));
  r(2, 19, 22, 1, tint('#e8e2d0'));
}

function fireflies(frame: Frame, lot: Lot, index: number, level: number, glows: Glow[]): void {
  const { t } = frame;
  const floor = base(lot, frame.sea);
  for (let k = 0; k < (level === 3 ? 9 : 4); k++) {
    if (Math.sin(t * 1.8 + k * 2.1 + index) < 0) continue;
    const x = lot.x + 16 + Math.round(Math.sin(t * (0.3 + rnd(k) * 0.4) + k * 2.4) * 22);
    const y = floor - 8 - Math.round(rnd(k + index) * 46 + Math.cos(t * 0.7 + k) * 5);
    glows.push({ x, y, radius: 5, colour: '#b8f060', strength: 0.75 });
    // radius 0 is the firefly itself
    glows.push({ x, y, radius: 0, colour: '#f4ffc0', strength: 1 });
  }
}

/** The month that is running: the wall rises with the days, inside a scaffold, beside a crane. */
export function site(frame: Frame, lot: Lot, index: number): void {
  const { f, t, tint } = frame;
  const floor = base(lot, frame.sea);
  const c = wall(frame, index, LEVEL[lot.look as Look]);
  const built = Math.max(6, Math.round(lot.h * (lot.progress ?? 0)));
  const x = lot.x;

  // the wall so far, brick by brick, with openings once it is high enough
  f.r(x, floor - built, WIDTH, built, c);
  f.r(x + WIDTH - 5, floor - built, 5, built, mix(c, SHADE, 0.3));
  for (let y = 3; y < built; y += 4) f.r(x, floor - y, WIDTH, 1, mix(c, SHADE, 0.2));
  for (let k = 0; k < 5; k++) f.r(x + k * 7, floor - built - 2, 4, 2, c);
  f.r(x + 12, floor - Math.min(built, 14), 9, Math.min(built, 14), tint('#4a3550'));
  if (built > 30) for (let k = 0; k < 3; k++) f.r(x + 4 + k * 9, floor - 29, 6, 9, tint('#4a3550'));

  // scaffold: poles, planks and a brace
  const pole = tint('#9a6a48');
  const plank = tint('#e0b478');
  const top = lot.h + 2;
  for (const a of [-3, 10, 22, WIDTH + 2]) f.r(x + a, floor - top, 1, top, pole);
  for (let y = 14; y < top; y += 14) f.r(x - 4, floor - y, WIDTH + 8, 2, plank);
  f.line(x - 3, floor - 1, x + 10, floor - 13, pole);
  f.line(x + 22, floor - 15, x + WIDTH + 2, floor - 27, pole);

  // the crane, its load swinging over the wall
  const mast = x + WIDTH + 4;
  const jib = floor - lot.h - 16;
  const yellow = tint('#f0b32c');
  const dark = tint('#8a5a1e');
  f.r(mast, jib, 3, lot.h + 16, yellow);
  for (let y = 2; y < lot.h + 14; y += 4) f.r(mast, jib + y, 3, 1, dark);
  f.r(x + 4, jib, mast - x + 6, 2, yellow);
  f.r(mast + 4, jib + 2, 5, 4, tint('#8d7f92'));
  f.line(mast + 1, jib - 6, x + 8, jib, dark);
  f.r(mast, jib - 6, 3, 6, yellow);
  const hook = x + 12 + Math.round(Math.sin(t * 0.8) * 2);
  const rope = Math.max(3, lot.h - built + 4);
  f.line(x + 12, jib + 2, hook, jib + 2 + rope, dark);
  f.r(hook - 3, jib + 2 + rope, 7, 4, tint('#d9503f'));
  f.r(hook - 3, jib + 4 + rope, 7, 1, tint('#fff3e0'));
}

/** A month with nothing to show: a grassy plot and a small sign post. */
export function emptyPlot(frame: Frame, lot: Lot): void {
  const { f, season, tint } = frame;
  const floor = base(lot, frame.sea);
  const x = lot.x;
  const grass = ['#dbe4f2', '#86b56c', '#a9a765', '#b88a52'][season]!;
  f.r(x, floor - 3, WIDTH, 3, tint(grass));
  f.r(x, floor - 3, WIDTH, 1, mix(tint(grass), colour('#fff4c8'), 0.3));
  for (let k = 0; k < 9; k++) f.r(x + 2 + k * 3 + Math.floor(rnd(k + x) * 2), floor - 5 - Math.floor(rnd(k) * 3), 1, 3, tint(grass));
  // corner stakes and string
  for (const a of [0, WIDTH - 1]) f.r(x + a, floor - 9, 1, 9, tint('#9a6a48'));
  for (let a = 1; a < WIDTH - 1; a += 3) f.r(x + a, floor - 8, 2, 1, tint('#e8e2d0'));
  f.r(x + 16, floor - 16, 2, 14, tint('#7a5644'));
  f.r(x + 9, floor - 21, 16, 9, tint('#e8c896'));
  f.r(x + 9, floor - 13, 16, 1, tint('#9a6a48'));
  f.r(x + 12, floor - 18, 10, 1, tint('#9a6a48'));
  f.r(x + 12, floor - 16, 7, 1, tint('#9a6a48'));
}

/** The stone wall that holds a raised lot. */
export function terrace(frame: Frame, lot: Lot): void {
  if (!lot.e) return;
  const { f, season, tint } = frame;
  const y = base(lot, frame.sea);
  const stone = tint('#a99aa3');
  const joint = tint('#7d7086');
  const lip = season === 0 ? tint('#ffffff', 0.5) : tint('#e6d8c6');
  for (let row = 0; row < 9; row++) f.r(lot.x - 5 + (row >> 2), y + row, 43 - (row >> 2) * 2, 1, row === 0 ? lip : row % 3 === 0 ? joint : stone);
  for (let k = 0; k < 7; k++) f.r(lot.x - 2 + k * 6 + (k % 2) * 2, y + 1 + (k % 3) * 3, 1, 2, joint);
}

/** The month's name plate, orange while Pip is there. */
export function nameSign(frame: Frame, lot: Lot, index: number, near: boolean): void {
  const { f, tint } = frame;
  const { x, y } = signAt(lot, frame.sea);
  f.r(x, y, 15, 7, tint(near ? '#c4622d' : '#3a3356', 0.6));
  text(f, MONTHS[index]!, x + 2, y + 1, colour('#ffeccb'));
}

export const signAt = (lot: Spot, sea: number) => ({ x: lot.x + 8, y: lot.e ? sea - 5 - lot.e : sea + 1 });
