/** Net worth, goals and forecast: the lighthouse Pip builds, the ship in the yard and the crow's nest. */
import { colour, mix, rnd } from '../buffer';
import { SHADE, WHITE } from '../palette';
import type { Place } from '../place-types';
import { confetti, DARK, hammer, pier, post, SEA, share, water, wood, type Scene } from './common';

type Of<K extends Place['kind']> = Extract<Place, { kind: K }>;

export function networth(s: Scene, place: Of<'networth'>): void {
  const { f, air, t, tint } = s;
  const built = share(place.height);
  const height = Math.round(8 + built * 35);
  const x = 114;
  const base = SEA - 6;
  for (let j = 0; j < 12; j++) {
    const width = 58 - j * 2 - (j > 7 ? (j - 7) * 5 : 0);
    f.r(x - (width >> 1) + (j % 3), SEA + 3 - j, width, 1, tint(j > 9 ? '#a59ba6' : j % 4 === 3 ? '#6f667c' : '#867c90', j > 9 ? 0.5 : 1));
  }
  // the keeper's hut, once the tower is half way up
  if (built >= 0.5) {
    f.r(x + 15, base - 9, 14, 10, tint('#fffaf0', 0.8));
    f.r(x + 13, base - 12, 18, 3, tint('#2f6fc0', 0.8));
    f.r(x + 18, base - 6, 4, 4, mix(tint('#5c89b4'), colour('#ffd278'), air.lamp));
    f.r(x + 24, base - 5, 3, 6, tint('#2f6f6a'));
  }
  for (let y = 0; y < height; y++) {
    const width = 15 - Math.floor(y / 9);
    const paint = tint(Math.floor(y / 7) % 2 ? '#fff3e0' : '#d9503f');
    f.r(x - (width >> 1), base - 1 - y, width, 1, paint);
    f.r(x + (width >> 1) - 2, base - 1 - y, 3, 1, mix(paint, SHADE, 0.3));
  }
  f.r(x - 1, base - 7, 4, 7, tint(DARK));
  // scaffolding stands until the tower is whole
  if (built < 1) {
    const pole = tint('#c98f5a');
    for (const side of [-12, 12]) f.r(x + side, base - height - 5, 1, height + 5, pole);
    for (let y = height - 3; y > 4; y -= 11) f.r(x - 13, base - y, 27, 1, pole);
    f.line(x - 12, base, x - 8, base - 9, pole);
    f.line(x + 12, base, x + 8, base - 9, pole);
  }
  const y = base - height;
  f.r(x - 8, y - 2, 17, 2, colour(DARK));
  f.r(x - 4, y - 9, 9, 7, mix(tint('#cfe0ee'), colour('#ffe9a0'), 0.4 + air.lamp * 0.6));
  f.r(x - 6, y - 11, 13, 2, tint('#d9503f'));
  f.r(x - 3, y - 13, 7, 2, tint('#d9503f'));
  f.r(x, y - 15, 1, 2, colour(DARK));
  const swing = Math.cos(t * 0.8);
  f.beam(x, y - 6, (34 + built * 130) * Math.abs(swing), swing > 0 ? 1 : -1, 0.35 + air.lamp * 0.6, colour('#fff0b0'));
  f.light(x, y - 6, Math.round(14 + built * 12), colour('#ffd98a'), 0.25 + air.lamp * 0.5);
  if (air.lamp) f.light(x, base - 8, 24, colour('#ff9a3c'), air.lamp * 0.3);
  water(s);
  const foam = mix(colour(air.sea), WHITE, 0.55);
  for (let i = -30; i < 30; i += 7) f.r(x + i + Math.round(Math.sin(t * 1.6 + i)), SEA + 4, 5, 1, foam);
  pier(s, 74);
  post(s, 17, SEA - 3);
  // the stones still to be laid
  const stones = Math.ceil((1 - built) * 5);
  for (let i = 0; i < stones; i++) {
    const at = i < 3 ? [58 + i * 7, SEA - 9] : [61 + (i - 3) * 7, SEA - 15];
    f.r(at[0]!, at[1]!, 6, 6, tint(i % 2 ? '#fff3e0' : '#c95a48'));
    f.r(at[0]!, at[1]! + 5, 6, 1, tint('#7d7084'));
  }
  s.pip(28, SEA - 27);
  if (built < 1) hammer(s, 52);
}

export function goals(s: Scene, place: Of<'goals'>): void {
  const { f, t, tint } = s;
  const progress = share(place.progress);
  const launched = progress >= 1;
  water(s);
  const x = 70;
  const y = SEA - 12 + (launched ? Math.round(Math.sin(t * 1.6)) : 0);
  if (!launched) {
    for (let i = 0; i < 4; i++) f.r(x + 8 + i * 22, SEA + 6, 4, 12, tint('#5f4038'));
    wood(s, x - 4, SEA + 8, 96, 4);
  }
  // planks go on from the keel up; the ribs show where they are missing
  const bare = Math.round(20 * (1 - progress));
  for (let j = 0; j < 20; j++) {
    const q = Math.round((j / 19) ** 2 * 17);
    const width = 88 - q * 2;
    if (j >= bare) {
      f.r(x + q, y + j, width, 1, tint(j % 4 === 0 ? '#e0a070' : j % 4 === 3 ? '#6f3530' : j > 14 ? '#a8473c' : '#c9764a'));
      continue;
    }
    f.p(x + q, y + j, tint('#d8a970'));
    f.p(x + q + width, y + j, tint('#d8a970'));
    for (let i = 8; i < width - 4; i += 9) f.r(x + q + i, y + j, 2, 1, tint('#b98a5c'));
  }
  if (progress > 0.55) {
    const mast = Math.round(Math.min(1, (progress - 0.55) / 0.4) * 42);
    f.r(x + 43, y - mast, 2, mast, tint('#6f4a38'));
  }
  if (launched) {
    for (let j = 0; j < 32; j++) {
      const belly = Math.round(Math.sin((j / 32) * Math.PI) * 5 + Math.sin(t * 2));
      f.r(x + 46, y - 38 + j, 14 + belly + (j >> 2), 1, tint(j > 12 && j < 19 ? '#d9503f' : '#fff6e4'));
      f.r(x + 42 - Math.round(j * 0.7), y - 36 + j, Math.round(j * 0.7), 1, tint('#efe0c8'));
    }
    f.r(x + 45, y - 45, 9, 4, tint('#2f8f8a'));
    f.r(x + 43, y - 45, 2, 7, tint('#6f4a38'));
    confetti(s);
  }
  pier(s, 62);
  post(s, 11, SEA - 3);
  if (!launched) post(s, 163, SEA + 8, 30);
  s.pip(27, SEA - 27);
  if (!launched) hammer(s, 52);
}

export function forecast(s: Scene, place: Of<'forecast'>): void {
  const { f, t, tint } = s;
  const storm = place.weather === 'storm';
  if (place.weather !== 'clear') {
    const body = tint(storm ? '#4a4a70' : '#e4e5f0', 0.6);
    const under = tint(storm ? '#33335a' : '#a3a6c4', 0.6);
    // a wide view has weather all the way to its edge
    for (let shift = 0; shift === 0 || 165 + shift < f.ox + f.w; shift += 58) {
      for (const [x, y, radius] of [[108, 27, 9], [122, 21, 12], [139, 23, 11], [154, 29, 9]] as const) f.disc(x + shift, y, radius, body);
      f.r(101 + shift, 32, 62, 5, under);
    }
    if (storm) {
      const drop = colour('#b4ccf4');
      for (let i = 0; i < 26; i++) {
        const x = 103 + rnd(i) * 56;
        const y = 38 + ((rnd(i + 3) * 28 + t * 40) % 28);
        f.line(x, y, x - 1, y + 3, drop);
      }
      if (t % 2.6 < 0.24) {
        const bolt = colour('#fff6b0');
        f.line(130, 37, 125, 47, bolt);
        f.line(125, 47, 131, 48, bolt);
        f.line(131, 48, 126, 61, bolt);
        f.light(128, 46, 40, colour('#cfd8ff'), 0.7);
      }
    }
  } else {
    const x = 132 + Math.round(Math.sin(t * 0.25) * 12);
    for (let j = 0; j < 17; j++) f.r(x + 1, SEA - 21 + j, 1 + (j >> 1), 1, tint(j > 6 && j < 10 ? '#d9503f' : '#fffaf0', 0.8));
    for (let j = 2; j < 16; j++) f.r(x - 1 - (j >> 2), SEA - 21 + j, 1 + (j >> 2), 1, tint('#e6d9c4', 0.8));
    f.r(x - 8, SEA - 4, 19, 2, tint('#8a3f36'));
    f.r(x - 6, SEA - 2, 15, 2, tint('#5f2a2e'));
    for (let i = 0; i < 3; i++) {
      const x = 104 + ((t * 6 + i * 20) % 60);
      const y = 20 + i * 7;
      const flap = Math.sin(t * 6 + i) > 0 ? -1 : 1;
      f.p(x, y, WHITE);
      f.p(x - 1, y + flap, WHITE);
      f.p(x + 1, y + flap, WHITE);
    }
  }
  water(s);
  // the mast stands on the end of a pier, with stays down to it
  const deck = SEA + 9;
  f.line(41, 57, 12, deck - 3, tint('#4c3a48'));
  f.line(41, 57, 70, deck - 3, tint('#4c3a48'));
  pier(s, 78, deck);
  f.r(39, 48, 4, deck - 51, tint('#6f4a38'));
  f.r(39, 48, 1, deck - 51, tint('#a87850'));
  for (let y = 60; y < deck - 5; y += 5) f.r(37, y, 8, 1, tint('#d8a970'));
  s.pip(28, 26);
  for (let j = 0; j < 11; j++) f.r(24 + (j >> 2), 44 + j, 35 - (j >> 2) * 2, 1, tint(j % 4 === 0 ? '#d8a970' : '#8a5a40'));
  post(s, 70, deck - 3, 22);
  const sway = Math.round(Math.sin(t * 0.7) * 2);
  f.line(48, 35, 62, 32 + sway, colour('#c98a3a'));
  f.line(48, 36, 62, 33 + sway, colour('#c98a3a'));
  f.line(48, 37, 62, 34 + sway, colour('#8a5a2c'));
  f.r(62, 30 + sway, 3, 6, colour('#ffe08a'));
}
