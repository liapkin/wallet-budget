/** Recurring, records and budget: the ferries, fishing for receipts and the cargo boat. */
import { colour, lerp, mix, rnd } from '../buffer';
import { text } from '../font';
import { WHITE } from '../palette';
import type { Place } from '../place-types';
import { DARK, hull, lamp, pier, post, SEA, share, water, type Scene } from './common';

type Of<K extends Place['kind']> = Extract<Place, { kind: K }>;

export function recurring(s: Scene, place: Of<'recurring'>): void {
  const { f, air, t, tint } = s;
  water(s);
  const days = place.days.slice(0, 3).map((d) => Math.round(share(d, 99)));
  const moored = !days.length;
  const window = mix(tint('#5c89b4'), colour('#ffd278'), air.lamp);
  (moored ? [null, null, null] : days).forEach((d, i) => {
    const x = 65 + i * 34 + (moored ? 0 : Math.round(Math.sin(t * 0.5 + i)));
    const y = SEA - 6 + i * 2 + Math.round(Math.sin(t * 1.5 + i * 2));
    const paint = ['#d9503f', '#2f8f8a', '#e2933a'][i]!;
    f.r(x + 6, y - 9, 20, 9, tint('#fff3e0'));
    f.r(x + 10, y - 15, 5, 6, tint(paint));
    for (let w = 0; w < 3; w++) f.r(x + 8 + w * 6, y - 6, 4, 3, window);
    hull(s, x, y, 32, paint);
    f.light(x + 16, y - 4, 14, colour('#ffab4a'), air.lamp * 0.35);
    if (d === null) {
      f.r(x + 28, y - 19, 1, 19, colour(DARK));
      const wave = Math.round(Math.sin(t * 4 + i));
      f.r(x + 19, y - 19 + wave, 9, 6, tint('#6fae5a'));
      for (const [dx, dy] of [[2, 3], [3, 4], [4, 3], [5, 2], [6, 1]] as const) f.p(x + 19 + dx, y - 19 + wave + dy, WHITE);
      return;
    }
    const label = String(d);
    const width = label.length * 4 + 5;
    const left = x + 26 - width;
    f.r(x + 21, y - 15, 1, 6, colour(DARK));
    f.r(left, y - 24, width, 9, colour(d <= 1 ? '#ffe08a' : '#fff3e0'));
    text(f, label, left + 3, y - 22, colour(d <= 1 ? '#b3261e' : DARK));
  });
  pier(s, 61);
  post(s, 7, SEA - 3);
  // the bell rings when a ferry is nearly in
  f.r(48, SEA - 26, 2, 23, tint('#5f4038'));
  f.r(48, SEA - 27, 9, 2, tint('#5f4038'));
  const swing = days.some((d) => d <= 1) ? Math.round(Math.sin(t * 9) * 1.5) : 0;
  f.r(53 + swing, SEA - 25, 3, 2, colour('#f0b32c'));
  f.r(52 + swing, SEA - 23, 5, 3, colour('#f0b32c'));
  f.r(51 + swing, SEA - 20, 7, 1, colour('#a86f1c'));
  s.pip(18, SEA - 27);
}

export function records(s: Scene, place: Of<'records'>): void {
  const { f, air, t, tint } = s;
  water(s);
  pier(s, 92);
  post(s, 11, SEA - 3, 30);
  const cycle = (t * 0.32) % 1;
  const pull = cycle > 0.6 ? (cycle - 0.6) / 0.4 : 0;
  const hx = Math.round(lerp(130, 98, pull));
  const hy = Math.round(SEA + 12 + Math.sin(t * 3) - pull * 34);
  const paper = colour('#fffdf4');
  const ink = colour('#8f95a8');
  f.line(68, SEA - 13, 108, SEA - 40, tint('#8a5a40'));
  f.line(108, SEA - 40, hx, hy, WHITE);
  if (pull) {
    f.r(hx - 4, hy, 9, 12, paper);
    for (let i = 0; i < 4; i++) f.r(hx - 2, hy + 2 + i * 2, i % 2 ? 3 : 5, 1, ink);
    for (const dx of [-3, 0, 3]) f.p(hx + dx, hy + 12, paper);
  } else {
    f.r(hx - 1, hy, 3, 2, colour('#d9503f'));
    f.r(hx - 1, hy + 2, 3, 1, WHITE);
    f.r(hx - 6, hy + 4, 13, 1, mix(colour(air.sea), WHITE, 0.5));
  }
  // the bucket, and what is already in it
  const receipts = Math.round(share(place.receipts, 7));
  for (let i = 0; i < receipts; i++) {
    const x = 24 + ((i * 5) % 14);
    const y = SEA - 16 - Math.floor(i / 3) * 4 - (i % 2) * 2;
    f.r(x, y, 5, 9, i % 2 ? paper : colour('#e4dcc8'));
    f.r(x + 1, y + 2, 3, 1, ink);
  }
  for (let j = 0; j < 10; j++) f.r(21 + (j >> 2), SEA - 13 + j, 22 - (j >> 2) * 2, 1, tint(j % 4 === 1 ? '#5c6488' : '#8f9ab8'));
  s.pip(46, SEA - 27);
  // fish
  for (let i = 0; i < 5; i++) {
    const x = 104 + ((rnd(i) * 60 + t * (4 + i)) % 60);
    const y = SEA + 16 + ((i * 5) % 12);
    f.r(x, y, 5, 2, mix(colour(air.sea), WHITE, 0.35));
    f.p(x - 1, y - 1, mix(colour(air.sea), WHITE, 0.35));
  }
}

export function budget(s: Scene, place: Of<'budget'>): void {
  const { f, air, t, tint } = s;
  water(s);
  const load = share(place.load, 2);
  const over = load > 1;
  const low = Math.round(over ? 8 + Math.min(4, (load - 1) * 16) : load * 6);
  const y = SEA - 10 + low + Math.round(Math.sin(t * 1.5));
  const x = 37;
  const tilt = (q: number) => (over ? Math.round((q - 50) * 0.05) : 0);
  const box = (q: number, up: number, paint: string) => {
    const top = y - up + tilt(q);
    f.r(x + q, top, 13, 11, tint(paint));
    f.r(x + q, top, 13, 1, tint('#ffe0b0'));
    f.line(x + q + 1, top + 1, x + q + 11, top + 10, tint('#6f4a38'));
    f.r(x + q + 12, top, 1, 11, tint('#6f4a38'));
  };
  const places = [[38, 11], [52, 11], [66, 11], [80, 11], [45, 22], [59, 22], [73, 22], [52, 33], [66, 33]] as const;
  const paints = ['#c98f5a', '#d9a066', '#b87a4c', '#cf9660', '#5f9a92', '#c96a5a', '#d9a94a', '#8a76b0', '#c98f5a'];
  const crates = over ? Math.max(8, Math.min(9, Math.round(load * 7))) : Math.round(load * 7);
  for (let i = 0; i < crates; i++) box(places[i]![0], places[i]![1], paints[i]!);
  // the stern lantern
  f.r(x + 3, y - 19 + tilt(3), 1, 17, colour(DARK));
  lamp(s, x + 3, y - 24 + tilt(3));
  f.light(x + 62, y - 14, 40, colour('#ffab4a'), air.lamp * 0.35);
  s.pip(x + 8, y - 21 + tilt(20));
  for (let q = 0; q < 102; q++) {
    const line = SEA + 6 + Math.round(Math.sin(q * 0.3 + t * 3));
    const end = q < 8 ? 8 - q : q > 93 ? q - 93 : 0;
    const top = y + tilt(q) - (q < 4 || q > 97 ? 3 : 0);
    f.p(x + q, top, tint('#ffe0b0'));
    f.r(x + q, top + 1, 1, Math.min(line - top, Math.max(3, 19 - Math.round(end * 1.5))), tint('#3f6f9c'));
    if (top + 9 < line) f.r(x + q, top + 8, 1, 2, tint('#fff3e0'));
  }
  const foam = mix(colour(air.sea), WHITE, 0.6);
  for (let i = 0; i < 116; i += 2) f.p(x - 7 + i, SEA + 5 + Math.round(Math.sin(i * 0.3 + t * 3)), foam);
  if (!over) return;
  // water coming over the side
  for (let i = 0; i < 3; i++) {
    const q = (t * 1.1 + i / 3) % 1;
    for (const [from, side] of [[x - 2, -1], [x + 102, 1]] as const) f.r(from + side * q * 14, y - 4 - Math.sin(q * Math.PI) * 13, 2, 2, colour('#bfe6ff'));
  }
}
