/** Small things to notice: the cat, barrels and crates, a sail, fish, the buoy, birds and a shooting star. */
import { clamp, colour, mix, rnd } from './buffer';
import { SHADE, WHITE, type Frame } from './palette';
import { base, type Lot } from './town';

export function quayLife(frame: Frame, lots: readonly Lot[]): void {
  lots.forEach((lot, i) => {
    const x = lot.x + 35;
    const y = base(lot, frame.sea);
    if (i % 4 === 0) cat(frame, x, y);
    else if (i % 4 === 2) cargo(frame, x, y);
  });
}

/** A ginger cat, pale enough to be seen at night. */
function cat(frame: Frame, x: number, y: number): void {
  const { f, t, tint } = frame;
  const fur = tint('#f6b56a', 0.35);
  const stripe = tint('#c9773a', 0.35);
  const wag = Math.round(Math.sin(t * 2));
  f.r(x - 3, y - 4, 5, 4, fur);
  f.r(x - 5, y - 7, 4, 4, fur);
  f.p(x - 5, y - 8, fur);
  f.p(x - 2, y - 8, fur);
  f.p(x - 4, y - 6, SHADE);
  f.p(x - 2, y - 6, SHADE);
  f.r(x - 1, y - 4, 1, 2, stripe);
  f.r(x + 1, y - 4, 1, 2, stripe);
  f.line(x + 2, y - 2, x + 4, y - 5 + wag, fur);
}

/** A barrel and a crate. */
function cargo(frame: Frame, x: number, y: number): void {
  const { f, tint } = frame;
  f.r(x - 3, y - 7, 5, 7, tint('#9a6a48'));
  f.r(x - 3, y - 5, 5, 1, tint('#5f4038'));
  f.r(x - 3, y - 2, 5, 1, tint('#5f4038'));
  f.r(x + 5, y - 5, 5, 5, tint('#c98f5a'));
  f.r(x + 5, y - 5, 5, 1, tint('#ffe0b0'));
}

/** By day a sail passes and fish jump, by night a buoy blinks and a star falls. */
export function seaLife(frame: Frame, width: number, lighthouse: number): void {
  const { f, air, t, tint } = frame;
  const sea = frame.sea;
  const water = colour(air.sea);
  if (1 - clamp(air.star * 2.2, 0, 1) > 0.2) {
    const x = Math.round((t * 5) % (width + 80)) - 40;
    const y = sea + 15 + Math.round(Math.sin(t * 1.3));
    for (let j = 0; j < 19; j++) {
      f.r(x + 1, y - 20 + j, 1 + (j >> 1), 1, tint(j > 8 && j < 12 ? '#d9503f' : '#fffaf0'));
      f.r(x - 1 - (j >> 2), y - 18 + j, 1 + (j >> 2), 1, tint('#e6d9c4'));
    }
    f.r(x - 9, y, 20, 2, tint('#e8b27a'));
    f.r(x - 7, y + 2, 16, 2, tint('#3f6f9c'));
    f.r(x - 8, y + 5, 18, 1, mix(water, WHITE, 0.4));

    const q = t % 6;
    if (q < 1) {
      const fx = f.ox + Math.round(rnd(Math.floor(t / 6)) * f.w * 0.8 + 15 + q * 14);
      const leap = Math.round(Math.sin(q * Math.PI) * 13);
      f.r(fx, sea + 34 - leap, 5, 3, tint('#9fc4d8'));
      f.r(fx + (q < 0.5 ? -2 : -1), sea + 33 - leap, 2, 4, tint('#7fa8c4'));
      f.r(fx - 4, sea + 37, 12, 1, mix(water, WHITE, 0.6));
    }
  }

  const x = lighthouse - 62;
  const y = sea + 20 + Math.round(Math.sin(t * 1.8));
  f.r(x - 3, y, 7, 4, tint('#d9503f'));
  f.r(x - 2, y - 5, 5, 5, tint('#fff3e0'));
  f.r(x, y - 9, 1, 4, tint('#33385c'));
  if (Math.sin(t * 2.4) > 0.3) {
    f.r(x - 1, y - 11, 3, 3, colour('#ff6a55'));
    f.light(x, y - 10, 13, colour('#ff6a55'), air.lamp * 0.8);
  }

  const q = (t % 9) / 0.9;
  if (air.star <= 0.6 || q >= 1) return;
  const sx = f.ox + Math.round(f.w * (0.2 + rnd(Math.floor(t / 9)) * 0.5) + q * 46);
  const sy = f.oy + 8 + Math.round(q * 20);
  for (let i = 0; i < 12; i++) f.p(sx - i * 2, sy - i, mix(WHITE, colour(air.top), i / 12));
}

export function birds(frame: Frame): void {
  const { f, air, t } = frame;
  if (air.star >= 0.4 || frame.weather === 'storm' || frame.weather === 'rain') return;
  for (let i = 0; i < 3; i++) {
    const x = f.ox + Math.round((rnd(i) * f.w + t * (6 + i * 2)) % (f.w + 20)) - 10;
    const y = f.oy + 16 + i * 9 + Math.round(Math.sin(t + i) * 3);
    const flap = Math.sin(t * 6 + i) > 0 ? -1 : 1;
    for (const [dx, dy] of [[0, 0], [-1, flap], [1, flap], [-2, flap], [2, flap]] as const) f.p(x + dx, y + dy, WHITE);
  }
}
