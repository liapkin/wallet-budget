/** What the nine page scenes share: the waterline, planks, lamps, hulls and the far view. */
import { colour, mix, rnd } from '../buffer';
import { WHITE, type Frame } from '../palette';
import type { PlaceMood } from '../place-types';

/** World row of the waterline. A scene is composed in 176 columns around column 88. */
export const SEA = 66;
export const COLUMNS = 176;
export const DARK = '#2a2b48';

export type Scene = Frame & {
  mood: PlaceMood;
  /** Draws Pip with the sprite's corner at `x`, `y`; the feet are 24 rows below. */
  pip: (x: number, y: number) => void;
};

/** `v` held within 0..max; anything that is not a positive number is 0. */
export const share = (v: number, max = 1) => (v > 0 ? Math.min(v, max) : 0);

export const water = ({ f, t, air }: Scene) => f.water(SEA, t, colour(air.sea));

export function wood({ f, tint, season }: Scene, x: number, y: number, width: number, height: number): void {
  f.r(x, y, width, height, tint('#9a6a48'));
  f.r(x, y, width, 1, season === 0 ? tint('#ffffff', 0.5) : tint('#d8a970'));
  for (let i = 7; i < width; i += 8) f.r(x + i, y + 1, 1, height - 1, tint('#6f4a38'));
}

/** A pier from the left edge of the view to column `to`. */
export function pier(s: Scene, to: number, y = SEA): void {
  const from = s.f.ox;
  for (let x = to - 8; x > from - 3; x -= 18) s.f.r(x, y, 3, 26, s.tint('#5f4038'));
  wood(s, from, y - 3, to - from, 6);
}

export function lamp({ f, air, tint }: Scene, x: number, y: number, k = 1): void {
  f.r(x - 2, y, 5, 7, colour(DARK));
  f.r(x - 1, y + 1, 3, 5, mix(tint('#8c93b8'), colour('#ffe08a'), k));
  f.light(x, y + 3, 22, colour('#ffab4a'), k * air.lamp * 0.7);
}

/** A lamp on a post standing on `floor`. */
export function post(s: Scene, x: number, floor: number, height = 26): void {
  s.f.r(x, floor - height + 6, 1, height - 6, colour(DARK));
  lamp(s, x, floor - height);
}

export function hull({ f, tint }: Scene, x: number, y: number, width: number, hex: string): void {
  for (let j = 0; j < 10; j++) {
    const q = Math.round(j < 3 ? j * 0.7 : (j - 1) * 1.1);
    f.r(x + q, y + j, width - q * 2, 1, tint(j === 0 ? '#ffe0b0' : j > 7 ? '#5f2a2e' : hex));
  }
}

/** A barrel and a crate on `floor`. */
export function cargo({ f, tint }: Scene, x: number, floor: number): void {
  f.r(x, floor - 9, 7, 9, tint('#9a6a48'));
  f.r(x, floor - 7, 7, 1, tint('#5f4038'));
  f.r(x, floor - 3, 7, 1, tint('#5f4038'));
  f.r(x + 9, floor - 7, 8, 7, tint('#c98f5a'));
  f.r(x + 9, floor - 7, 8, 1, tint('#ffe0b0'));
}

export function hammer({ f, t, tint }: Scene, x: number): void {
  const down = Math.sin(t * 7) > 0;
  f.line(x, SEA - 12, x + (down ? 9 : 5), down ? SEA - 14 : SEA - 23, tint('#6f4a38'));
  f.r(x + (down ? 9 : 3), down ? SEA - 18 : SEA - 27, down ? 4 : 7, down ? 8 : 4, colour('#8f95a8'));
  // sparks
  if (!down) return;
  for (const [dx, dy] of [[14, -17], [15, -11], [16, -14]] as const) f.p(x + dx, SEA + dy, colour('#ffe08a'));
}

export function confetti({ f, t }: Scene): void {
  const colours = ['#ffd278', '#ff8a9a', '#9fe0d0'];
  for (let i = 0; i < 26; i++) f.p(12 + rnd(i) * 152, (rnd(i + 5) * 60 + t * 13) % 60, colour(colours[i % 3]!));
}

/** What a wide view shows beyond the scene: a sail on the horizon and a far light on its rock. */
export function farView(s: Scene, light: boolean): void {
  const { f, t, air, tint } = s;
  if (f.w <= COLUMNS + 24) return;
  const sail = f.ox + Math.floor((f.w * 0.88 + t * 1.2) % (f.w + 12)) - 6;
  for (let j = 0; j < 9; j++) f.r(sail, SEA - 13 + j, 1 + (j >> 1), 1, tint('#fffaf0', 0.8));
  f.r(sail - 3, SEA - 3, 10, 2, tint('#8a3f36', 0.8));
  if (!light || f.ox > -20) return;
  const x = f.ox + 15;
  f.r(x - 9, SEA - 4, 19, 4, tint('#746a80'));
  f.r(x - 6, SEA - 6, 12, 2, tint('#a59ba6'));
  for (let i = 0; i < 17; i++) f.r(x - 2, SEA - 7 - i, 5, 1, tint(Math.floor(i / 4) % 2 ? '#d9503f' : '#fff3e0', 0.8));
  f.r(x - 1, SEA - 27, 3, 3, mix(tint('#cfe6f2'), colour('#fff0b0'), Math.max(air.lamp, 0.3)));
  f.r(x - 2, SEA - 29, 5, 2, tint('#d9503f'));
  f.light(x, SEA - 26, 14, colour('#ffd98a'), air.lamp * (0.45 + 0.25 * Math.sin(t * 1.3)));
  f.p(x, SEA - 26, mix(colour('#fff0b0'), WHITE, 0.5));
}
