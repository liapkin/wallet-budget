/** Cash, groceries and habits, all ashore: coins on the quay, the market stall and the lanterns. */
import { colour, rnd } from '../buffer';
import type { Place } from '../place-types';
import { cargo, confetti, DARK, lamp, pier, post, SEA, share, water, wood, type Scene } from './common';

type Of<K extends Place['kind']> = Extract<Place, { kind: K }>;

export function cash(s: Scene, place: Of<'cash'>): void {
  const { f, t, tint } = s;
  water(s);
  const left = f.ox;
  for (let x = 5 - Math.ceil((5 - left) / 24) * 24; x < left + f.w; x += 24) f.r(x, SEA + 11, 4, 20, tint('#5f4038'));
  wood(s, left, SEA - 3, f.w, 14);
  if (left < -28) cargo(s, left + 8, SEA - 3);
  if (left < -28) cargo(s, left + f.w - 24, SEA - 3);
  post(s, 157, SEA - 3, 28);
  const stacks = Math.round(share(place.stacks, 6));
  const gold = colour('#f0b32c');
  const shine = colour('#ffe08a');
  const edge = colour('#a86f1c');
  [7, 12, 9, 14, 5, 10].slice(0, stacks).forEach((height, i) => {
    const x = 74 + i * 12;
    for (let k = 0; k < height; k++) {
      f.r(x, SEA - 5 - k * 2, 9, 1, edge);
      f.r(x, SEA - 6 - k * 2, 9, 1, gold);
      f.r(x + 1, SEA - 6 - k * 2, 2, 1, shine);
    }
    f.r(x + 1, SEA - 5 - height * 2, 7, 1, shine);
  });
  s.pip(32, SEA - 27);
  if (!stacks) return;
  // a coin tossed and turning
  const x = 63;
  const y = SEA - 14 - Math.round(Math.abs(Math.sin(t * 2.4)) * 17);
  const half = Math.round(Math.abs(Math.cos(t * 5)) * 3);
  for (let dy = -3; dy <= 3; dy++) {
    const width = Math.round(half * Math.sqrt(1 - (dy * dy) / 12));
    f.r(x - width, y + dy, width * 2 + 1, 1, Math.abs(dy) === 3 ? edge : gold);
  }
  f.p(x - (half >> 1), y - 1, shine);
  f.light(74 + stacks * 6, SEA - 12, 26, colour('#ffd278'), 0.15 + stacks * 0.04);
}

const PRODUCE = [['#d9503f', '#f07a5a'], ['#e8a33a', '#ffd06a'], ['#5fa052', '#8cc56e'], ['#8a5aa0', '#b98ad0']] as const;

export function groceries(s: Scene, place: Of<'groceries'>): void {
  const { f, tint, season, air } = s;
  const left = f.ox;
  const paving = SEA - 3;
  water(s);
  for (let x = 5 - Math.ceil((5 - left) / 24) * 24; x < left + f.w; x += 24) f.r(x, SEA + 14, 4, 16, tint('#5f4038'));
  f.r(left, paving, f.w, 17, tint('#9b8c98'));
  f.r(left, SEA + 12, f.w, 2, tint('#6f6478'));
  f.r(left, paving, f.w, 1, season === 0 ? tint('#ffffff', 0.5) : tint('#e0d0c4'));
  for (let i = 0; i < f.w / 9; i++) f.r(left + ((i * 23) % f.w), SEA + 1 + (i % 3) * 4, 8, 1, tint('#7d7084'));
  if (left < -28) {
    post(s, left + 14, paving, 34);
    cargo(s, left + f.w - 24, paving);
  }
  for (const x of [66, 155]) f.r(x, 24, 3, 46, tint('#6f4a38'));
  for (let i = 0; i < 12; i++) {
    const cloth = tint(i % 2 ? '#fff3e0' : '#d9503f');
    f.r(64 + i * 8, 18, 8, 11, cloth);
    f.r(65 + i * 8, 29, 6, 1, cloth);
    f.r(66 + i * 8, 30, 4, 1, cloth);
  }
  if (season === 0) f.r(64, 17, 96, 2, tint('#ffffff', 0.4));
  const filled = share(place.filled);
  const bought = Math.round(filled * 36);
  PRODUCE.forEach(([dark, light], i) => {
    const x = 71 + i * 21;
    for (let k = 0; k < Math.min(9, bought - i * 9); k++) {
      const fx = x + 1 + (k % 5) * 3 + (k > 4 ? 2 : 0);
      const fy = SEA - 16 - (k > 4 ? 3 : 0);
      f.r(fx, fy, 4, 4, tint(dark, 0.6));
      f.r(fx, fy, 2, 1, tint(light, 0.6));
    }
    f.r(x, SEA - 13, 18, 9, tint('#c98f5a'));
    f.r(x, SEA - 13, 18, 1, tint('#ffe0b0'));
    f.r(x, SEA - 9, 18, 1, tint('#8a5a40'));
  });
  f.r(68, SEA - 4, 88, 11, tint('#a87850'));
  f.r(68, SEA - 4, 88, 2, tint('#d8a970'));
  lamp(s, 111, 31);
  f.light(111, SEA - 14, 46, colour('#ffab4a'), air.lamp * 0.6);
  s.pip(32, SEA - 18);
  // Pip's basket
  if (bought) {
    f.r(16, SEA - 11, 3, 10, tint('#e0b070'));
    f.disc(24, SEA - 5, 3, tint('#5fa052'));
  }
  if (filled >= 1) {
    f.r(20, SEA - 13, 3, 12, tint('#e0b070'));
    f.disc(28, SEA - 5, 2, tint('#d9503f'));
  }
  f.r(13, SEA - 3, 19, 11, tint('#b98a5c'));
  f.r(13, SEA - 3, 19, 1, tint('#ffe0b0'));
  for (let i = 0; i < 4; i++) f.r(15 + i * 4, SEA - 2, 1, 10, tint('#8a5a40'));
}

const LANTERNS = ['#ff8a5c', '#ffd278', '#ff9fb0', '#9fe0d0', '#ffd278', '#c9a9ff', '#ff8a5c'];

export function habits(s: Scene, place: Of<'habits'>): void {
  const { f, air, t, tint } = s;
  const kept = LANTERNS.map((_, i) => !!place.days[i]);
  const cord = tint('#3a3356');
  for (const x of [8, 165]) f.r(x, 8, 3, 58, tint('#5f4038'));
  for (let i = 0; i <= 154; i++) f.p(10 + i, 10 + Math.sin((i / 154) * Math.PI) * 12, cord);
  // bunting to the edges of a wide view
  for (const [from, side] of [[9, -1], [166, 1]] as const) {
    const length = side < 0 ? from - f.ox : f.ox + f.w - from;
    for (let i = 0; i < length; i++) {
      const y = 10 + Math.sin(((i % 60) / 60) * Math.PI) * 9;
      f.p(from + side * i, y, cord);
      if (i % 9 === 4) for (let j = 0; j < 4; j++) f.r(from + side * i - 2 + (j >> 1), y + 1 + j, 5 - (j >> 1) * 2, 1, tint(LANTERNS[Math.floor(rnd(i + from) * 7)]!, 0.6));
    }
  }
  kept.forEach((on, i) => {
    const x = 24 + i * 21;
    const y = 11 + Math.round(Math.sin(((x - 10) / 154) * Math.PI) * 12 + Math.sin(t * 1.4 + i) * 0.6);
    f.r(x, y, 1, 2, colour(DARK));
    f.r(x - 2, y + 2, 5, 1, colour(DARK));
    f.r(x - 4, y + 3, 9, 8, on ? colour(LANTERNS[i]!) : tint('#6c6c8c'));
    f.r(x - 3, y + 4, 2, 6, on ? colour('#fff6d0') : tint('#8c8cab'));
    f.r(x - 2, y + 11, 5, 1, colour(DARK));
    if (on) f.light(x, y + 7, 17, colour(LANTERNS[i]!), 0.25 + air.lamp * 0.4);
  });
  water(s);
  pier(s, f.ox + f.w);
  if (f.ox < -28) {
    cargo(s, f.ox + 8, SEA - 3);
    cargo(s, f.ox + f.w - 24, SEA - 3);
  }
  // Pip stands under the lantern it lit last
  const last = kept.lastIndexOf(true);
  s.pip(Math.max(12, Math.min(144, 24 + last * 21 - 13)), SEA - 27);
  if (kept.every(Boolean)) confetti(s);
}
