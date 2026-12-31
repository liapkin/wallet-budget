/** Pip in a rowing boat or ashore, dressed for the season and the hour. */
import type { Mood } from '../../../../../shared/src/mood.ts';
import * as S from '../sprites';
import { colour, lerp, mix, type Colour } from './buffer';
import { WHITE, type Frame } from './palette';

const grid = (sprite: string) => sprite.trim().split('\n');
const HEAD = grid(S.PIP_HEAD);
const PURSE = grid(S.PIP_PURSE);
const BLINK = grid(S.PIP_EYES_BLINK);
const TEAR = grid(S.PIP_TEAR);
const FACES: Record<Mood['pip'], { eyes: string[]; mouth: string[]; blinks: boolean }> = {
  happy: { eyes: grid(S.PIP_EYES_HAPPY), mouth: grid(S.PIP_MOUTH_HAPPY), blinks: false },
  calm: { eyes: grid(S.PIP_EYES_OPEN), mouth: grid(S.PIP_MOUTH_CALM), blinks: true },
  worried: { eyes: grid(S.PIP_EYES_WORRIED), mouth: grid(S.PIP_MOUTH_WORRIED), blinks: true },
  sad: { eyes: grid(S.PIP_EYES_SAD), mouth: grid(S.PIP_MOUTH_SAD), blinks: true },
  asleep: { eyes: grid(S.PIP_EYES_ASLEEP), mouth: grid(S.PIP_MOUTH_CALM), blinks: false },
};
/** The colours of Pip's sprite characters. */
const INK: Record<string, string> = { t: '#1e211d', 5: '#e0961e', 2: '#c4622d', a: '#2d5a4a', s: '#fbfaf6', 1: '#6fb6ee' };

export type Boat = {
  x: number;
  y: number;
  direction: 1 | -1;
  hop: number;
  mood: Mood['pip'];
  /** Where Pip stands when it left the boat for a house up the hill. */
  ashore: { x: number; y: number } | null;
  /** Where Pip's feet were when it set off, and how far the leap from there has come, 0..1. */
  from: { x: number; y: number };
  leap: number;
};

/** Where Pip's feet are, in world pixels. */
export function feet({ x, y, hop, ashore, from, leap }: Boat) {
  const to = ashore ?? { x, y: y + 2 };
  const up = Math.sin(hop * Math.PI) * 16 + Math.sin(leap * Math.PI) * 18;
  return { x: lerp(from.x, to.x, leap), y: lerp(from.y, to.y, leap) - up };
}

/** Where Pip's sprite sits, in world pixels. */
export function pipAt(b: Boat) {
  const at = feet(b);
  return { x: Math.round(at.x) - 13, y: Math.round(at.y) - 24, width: 26, height: 24 };
}

export function boat(frame: Frame, b: Boat, pennants = 0): void {
  const { f, air, t, tint } = frame;
  const x = Math.round(b.x);
  const y = b.y;
  const sea = colour(air.sea);
  const row = Math.sin(t * 2.4);
  // shadow and oar
  f.r(x - 21, y + 7, 43, 2, mix(sea, colour('#0b1030'), 0.5));
  if (!b.ashore) f.line(x - b.direction * 7, y - 5, x - b.direction * Math.round(17 + row * 5), y + 9, tint('#d8a970', 0.5));

  if (!b.ashore || b.leap < 1) crew(frame, b);

  // hull
  const rim = colour('#e8b27a');
  for (let i = 0; i < 8; i++) {
    const half = i < 3 ? 24 - i : 21 - (i - 3) * 2;
    f.r(x - half, y - 1 + i, half * 2 + 1, 1, colour(i === 0 ? '#e8b27a' : i === 4 ? '#5f2a2e' : '#8a3f36'));
  }
  f.r(x - 25, y - 3, 3, 3, rim);
  f.r(x + 23, y - 3, 3, 3, rim);

  // pennants under the rim, as many as fit
  for (let k = 0; k < Math.min(pennants, 7); k++) {
    const px = x - 19 + k * 6;
    const flag = colour(['#ffd278', '#ff8a5c', '#8fd6c4'][k % 3]!);
    f.r(px, y, 3, 2, flag);
    f.r(px + 1, y + 2, 1, 1, flag);
  }

  // lantern on its pole, and its reflection
  const lamp = x + b.direction * 20;
  const iron = colour('#2a2234');
  f.r(lamp, y - 17, 1, 17, iron);
  f.r(lamp - 2, y - 22, 5, 7, iron);
  f.r(lamp - 1, y - 21, 3, 5, colour('#ffe08a'));
  f.light(lamp, y - 19, 34, colour('#ffab4a'), 0.22 + air.lamp * 0.5);
  if (air.lamp <= 0.2) return;
  for (let k = 0; k < 6; k++) f.r(lamp - 3 + Math.round(Math.sin(t * 3 + k * 1.7) * 2), y + 10 + k * 3, 7 - k, 1, mix(sea, colour('#ffc56e'), 0.75 - k * 0.1));
}

/** Pip in the boat, or standing where it went ashore. */
export function crew(frame: Frame, b: Boat): void {
  const at = pipAt(b);
  pip(frame, at.x, at.y, b.hop > 0 ? 'happy' : b.mood);
}

/** Pip standing with the sprite's corner at `x`, `y`; the feet are 24 rows below. */
export function pip(frame: Frame, x: number, y: number, mood: Mood['pip']): void {
  const { f, air, season, tod, t } = frame;
  const shade = colour(air.tint);
  const lit = (hex: string): Colour => mix(colour(hex), shade, air.ta * 0.12);
  const palette = Object.fromEntries(Object.entries(INK).map(([key, hex]) => [key, lit(hex)]));
  const face = FACES[mood];
  const eyes = face.blinks && t % 3.8 < 0.16 ? BLINK : face.eyes;
  for (const layer of [PURSE, HEAD, eyes, face.mouth]) f.sprite(layer, palette, x, y);
  if (mood === 'sad') f.sprite(TEAR, palette, x, y + Math.floor((t * 1.6) % 4));

  /** What Pip wears, measured from the sprite's corner. */
  const wear = (a: number, c: number, width: number, height: number, hex: string) => f.r(x + a, y + c, width, height, lit(hex));
  // a scarf in the cold half of the year
  if (season === 0 || season === 3) {
    const [cloth, stripe] = season ? ['#d9803a', '#f3c46a'] : ['#cf3f4a', '#fff3e0'];
    wear(6, 12, 14, 2, cloth!);
    for (let i = 0; i < 4; i++) wear(8 + i * 3, 12, 1, 2, stripe!);
    wear(16, 14, 3, 4, cloth!);
    wear(16, 17, 3, 1, stripe!);
  }
  if (tod === 3) nightcap(frame, x, y, mood === 'asleep', wear);
  else if (season === 2) {
    wear(9, 0, 8, 3, '#edc873');
    wear(9, 2, 8, 1, '#cf4f3c');
    wear(5, 3, 16, 1, '#f6dc92');
  } else if (season === 1) {
    wear(12, 0, 2, 4, '#ff9cba');
    wear(11, 1, 4, 2, '#ff9cba');
    wear(12, 1, 2, 2, '#ffe08a');
  }
  // a morning cup
  if (tod === 0) {
    wear(11, 11, 5, 4, '#fff8ea');
    wear(16, 12, 1, 2, '#fff8ea');
    wear(11, 14, 5, 1, '#cdbfae');
    wear(12, 11, 3, 1, '#7a4a32');
    for (let i = 0; i < 3; i++) f.p(x + 13 + Math.round(Math.sin(t * 3 + i * 1.6)), y + 9 - i * 2, WHITE);
  }
}

function nightcap(frame: Frame, x: number, y: number, asleep: boolean, wear: (a: number, b: number, w: number, h: number, hex: string) => void): void {
  const { f, air, t } = frame;
  const blue = '#4a62b8';
  const pale = '#7f97e6';
  wear(8, 2, 10, 2, '#fff3e0');
  wear(9, 0, 8, 2, blue);
  wear(10, -2, 7, 2, blue);
  wear(12, -4, 6, 2, blue);
  wear(14, -5, 5, 1, blue);
  wear(10, 0, 2, 2, pale);
  wear(12, -2, 1, 2, pale);
  wear(18, -6, 3, 3, '#fff3e0');
  if (!asleep) return;
  for (let i = 0; i < 2; i++) {
    const q = (t * 0.5 + i * 0.5) % 1;
    const zx = x + 23 + Math.round(q * 5);
    const zy = y - 1 - Math.round(q * 9);
    const z = mix(WHITE, colour(air.mid), q * 0.8);
    f.r(zx, zy, 3, 1, z);
    f.p(zx + 1, zy + 1, z);
    f.r(zx, zy + 2, 3, 1, z);
  }
}
