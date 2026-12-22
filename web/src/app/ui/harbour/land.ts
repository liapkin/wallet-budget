/** The hill and what stands on it between the houses, the quay, and the lanterns. */
import { colour, lerp, mix, rnd } from './buffer';
import type { Layout } from './layout';
import { SHADE, type Frame } from './palette';
import { base, type Glow, type Lot } from './town';

/** Height of the grassy slope at `x`: it rises under every house. */
function ground(lots: readonly Lot[], x: number): number {
  let height = 0;
  for (const lot of lots) height = Math.max(height, lot.e + 9 - Math.max(0, Math.abs(x - lot.x - 16) - 24) * 0.95);
  return Math.max(0, Math.round(height + Math.sin(x * 0.21) * 1.6 + Math.sin(x * 0.07) * 2));
}

export function hill(frame: Frame, layout: Layout, lots: readonly Lot[], glows: Glow[]): void {
  const { f, season, tint } = frame;
  const grass = tint(['#c3cbe0', '#86b56c', '#a9a765', '#b88a52'][season]!);
  const hi = mix(grass, colour('#fff4c8'), 0.3);
  const lo = mix(grass, SHADE, 0.2);
  const b = frame.sea - 6;
  for (let x = Math.min(-4, f.ox); x < Math.max(layout.width, f.ox + f.w); x++) {
    const y = ground(lots, x);
    if (y < 3) continue;
    f.r(x, b - y, 1, y, grass);
    f.r(x, b - y, 1, 2, season === 0 ? tint('#ffffff', 0.5) : hi);
    for (let k = 0; k < y / 16; k++) {
      if (rnd(x * 3 + k * 17) > 0.62) f.r(x, b - Math.floor(rnd(x + k * 31) * (y - 4)), 1, 2, rnd(x + k) > 0.5 ? lo : hi);
    }
  }

  windmill(frame, layout.mill, b - ground(lots, layout.mill) + 2);

  for (let i = 0; i < 26; i++) {
    const x = Math.floor(rnd(i + 11) * (layout.width - 60));
    const y = ground(lots, x);
    if (y <= 12) continue;
    const q = Math.floor(rnd(i + 31) * (y - 8));
    if (i % 3) {
      f.disc(x, b - q, 2 + (i % 2), tint(['#a9b3c8', '#6ea45a', '#7f9a50', '#c77a38'][season]!));
      f.p(x - 1, b - q - 2, hi);
    } else {
      tree(frame, x, b - q, 5);
    }
  }

  stonePath(frame, lots);
  if (layout.stairs !== undefined) stairs(frame, layout.stairs, glows);
  if (layout.chapel !== undefined) chapel(frame, layout.chapel, b - 30, glows);
  if (layout.stall !== undefined) stall(frame, layout.stall, b, glows);
}

/** One path from house to house, in month order. */
function stonePath(frame: Frame, lots: readonly Lot[]): void {
  const { f, tint } = frame;
  const stone = tint('#e2d2bd');
  const edge = tint('#a08f94');
  const b = frame.sea - 6;
  lots.forEach((from, i) => {
    const to = lots[(i + 1) % lots.length]!;
    // the quay is a path already, and on a phone the oldest and the newest month stand a whole hill apart
    if ((from.e === to.e && !from.e) || Math.abs(from.e - to.e) > 60) return;
    const [x0, x1, y0, y1] = [from.x + 16, to.x + 16, b - from.e + 1, b - to.e + 1];
    const steps = Math.max(6, Math.round(Math.hypot(x1 - x0, y1 - y0) / 2.5));
    for (let k = 0; k <= steps; k++) {
      const v = k / steps;
      const x = lerp(x0, x1, v) + Math.sin(v * Math.PI) * (i % 2 ? 7 : -7);
      const y = lerp(y0, y1, v);
      f.r(x - 3, y, 7, 2, stone);
      f.r(x - 3, y + 2, 7, 1, edge);
    }
  });
}

/** The winding steps from the quay up the hill, with their lamps. */
function stairs(frame: Frame, middle: number, glows: Glow[]): void {
  const { f, air, tint } = frame;
  const b = frame.sea - 6;
  for (let k = 0; k < 45; k++) {
    const y = b - k * 2;
    const x = middle + Math.round(Math.sin(k * 0.2) * 9);
    f.r(x - 5, y, 11, 1, tint('#e2d2bd'));
    f.r(x - 5, y + 1, 11, 1, tint('#a08f94'));
    if (k % 9 !== 4) continue;
    for (const d of [-9, 9]) {
      f.r(x + d, y - 9, 1, 9, tint('#2a2b48'));
      f.r(x + d - 1, y - 12, 3, 3, mix(tint('#cfd8e8'), colour('#ffe7a0'), air.lamp));
      glows.push({ x: x + d, y: y - 11, radius: 11, colour: '#ffab4a', strength: air.lamp * 0.6 });
    }
  }
}

function chapel(frame: Frame, x: number, y: number, glows: Glow[]): void {
  const { f, air, tint } = frame;
  f.r(x - 11, y - 14, 23, 15, tint('#fffaf0', 0.8));
  f.r(x + 7, y - 14, 5, 15, tint('#bdb8d4'));
  f.disc(x - 2, y - 15, 7, tint('#2f6fc0', 0.8));
  f.r(x - 11, y - 14, 19, 2, tint('#fffaf0', 0.7));
  f.r(x - 5, y - 20, 2, 2, tint('#7fb0ee'));
  f.r(x - 2, y - 26, 1, 4, tint('#e8b53c'));
  f.r(x - 4, y - 8, 5, 9, tint('#2f6fc0'));
  f.r(x + 3, y - 8, 3, 4, mix(tint('#7fa3c8'), colour('#ffd278'), air.lamp));
  glows.push({ x: x + 4, y: y - 6, radius: 11, colour: '#ff9a3c', strength: air.lamp * 0.5 });
}

/** A market stall with a striped awning; `b` is the ground it stands on. */
function stall(frame: Frame, x: number, b: number, glows: Glow[]): void {
  const { f, air, tint } = frame;
  f.r(x, b - 10, 20, 11, tint('#c98f5a'));
  for (let k = 0; k < 6; k++) f.r(x - 2 + k * 4, b - 17, 4, 5 + (k % 2), tint(k % 2 ? '#fff3e0' : '#d9503f'));
  f.r(x - 1, b - 12, 1, 12, tint('#6f4a38'));
  f.r(x + 20, b - 12, 1, 12, tint('#6f4a38'));
  const fruit = ['#d9503f', '#e8a33a', '#5fa052'];
  for (let k = 0; k < 6; k++) f.r(x + 2 + k * 3, b - 11, 2, 2, tint(fruit[k % 3]!));
  f.r(x, b - 9, 20, 1, tint('#ffe0b0'));
  glows.push({ x: x + 10, y: b - 12, radius: 15, colour: '#ffab4a', strength: air.lamp * 0.6 });
}

function windmill(frame: Frame, x: number, y: number): void {
  const { f, air, season, t, tint } = frame;
  const white = tint('#fff6e8');
  f.r(x - 4, y - 20, 9, 20, white);
  f.r(x + 2, y - 20, 3, 20, tint('#bcb5d2'));
  f.r(x - 5, y - 1, 11, 1, white);
  f.r(x - 5, y - 22, 11, 2, tint('#9a6246'));
  f.r(x - 3, y - 24, 7, 2, tint('#9a6246'));
  f.r(x - 1, y - 25, 3, 1, tint('#7a4a34'));
  f.r(x - 1, y - 6, 3, 6, tint('#2f6fc0'));
  f.r(x - 1, y - 12, 2, 3, mix(tint('#7fa3c8'), colour('#ffd278'), air.lamp));
  // four sails, faster in autumn
  for (let i = 0; i < 4; i++) {
    const angle = t * (season === 3 ? 1.1 : 0.55) + (i * Math.PI) / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    f.line(x, y - 20, x + cos * 16, y - 20 + sin * 16, tint('#7a5644'));
    for (let j = 5; j < 16; j++) {
      for (let e = 1; e < 5; e++) {
        f.p(Math.round(x + cos * j - sin * e), Math.round(y - 20 + sin * j + cos * e), tint(e === 4 ? '#d8cfc4' : '#fffaf0'));
      }
    }
  }
}

export function tree(frame: Frame, x: number, y: number, radius: number): void {
  const { f, season, tint } = frame;
  const trunk = tint('#6b4634');
  f.r(x, y - 9, 2, 9, trunk);
  const top = y - 9 - radius;
  if (season === 0) {
    // bare branches with a little snow
    for (const [dx, dy] of [[-radius, -radius], [radius, -radius], [-radius + 1, 1], [radius, 2], [0, -radius - 2]] as const) f.line(x + 1, y - 8, x + dx, top + dy, trunk);
    for (const [dx, dy] of [[-radius, -radius], [radius, -radius], [0, -radius - 2]] as const) f.r(x + dx - 1, top + dy - 1, 4, 1, tint('#ffffff', 0.5));
    return;
  }
  const leaf = tint(['#8792a8', '#f39ab8', '#4f9450', '#dc8230'][season]!);
  f.disc(x + 1, top, radius, leaf);
  f.disc(x - 1, top - 1, radius - 2, mix(leaf, colour('#fff2b0'), 0.25));
  for (let i = 0; i < 12; i++) f.p(x + 1 + (rnd(i + x) - 0.5) * radius * 1.8, top + rnd(i + x + 9) * radius * 0.8, mix(leaf, SHADE, 0.35));
}

/** Beside each lot, a lamp or a tree. */
export function beside(frame: Frame, lot: Lot, index: number, glows: Glow[]): void {
  const { f, air, tint } = frame;
  const x = lot.x + 38;
  const y = base(lot, frame.sea);
  if (index % 2) return tree(frame, x, y, 5);
  const iron = tint('#2a2b48');
  f.r(x, y - 18, 1, 18, iron);
  f.r(x - 2, y - 23, 5, 5, iron);
  f.r(x - 1, y - 22, 3, 3, mix(tint('#cfd8e8'), colour('#ffe7a0'), air.lamp));
  glows.push({ x, y: y - 21, radius: 16, colour: '#ffab4a', strength: air.lamp * 0.62 });
}

export function quay(frame: Frame, width: number): void {
  const { f, season, tint } = frame;
  const stone = tint('#8d7f92');
  const top = frame.sea - 6;
  f.r(f.ox, top, f.w, 6, stone);
  f.r(f.ox, top, f.w, 1, season === 0 ? tint('#ffffff', 0.5) : mix(stone, colour('#ffe9c8'), 0.4));
  const count = Math.max(width, f.w) / 9;
  for (let i = 0; i < count; i++) f.r(f.ox + i * 9 + 3, frame.sea - 4 + (i % 2) * 2, 5, 1, mix(stone, SHADE, 0.22));
}

/** Lanterns strung between neighbours who both had a fair month. */
export function garlands(frame: Frame, lots: readonly Lot[], glows: Glow[]): void {
  const { f, air, tint } = frame;
  const sea = frame.sea;
  const fair = (lot: Lot) => lot.progress === null && (lot.look === 'good' || lot.look === 'tight');
  for (let i = 0; i < lots.length - 1; i++) {
    const p = lots[i]!;
    const q = lots[i + 1]!;
    if (!fair(p) || !fair(q) || Math.abs(p.x - q.x) > 60) continue;
    const [a, b] = p.x < q.x ? [p, q] : [q, p];
    const [x0, x1, y0, y1] = [a.x + 26, b.x + 8, sea - 8 - a.e - a.h, sea - 8 - b.e - b.h];
    // a rope that would hang almost straight down is left out
    if (Math.abs(y1 - y0) > 2 * Math.abs(x1 - x0)) continue;
    const at = (v: number) => [Math.round(lerp(x0, x1, v)), Math.round(lerp(y0, y1, v) + Math.sin(v * Math.PI) * 6)] as const;
    for (let k = 0; k <= 50; k++) f.p(...at(k / 50), tint('#2a2b48'));
    for (let k = 1; k < 6; k++) {
      const [x, y] = at(k / 6);
      const flame = ['#ff8a5c', '#ffd278', '#ff9fb0'][k % 3]!;
      f.r(x, y + 1, 2, 2, colour(flame));
      if (k % 2) glows.push({ x, y: y + 1, radius: 7, colour: flame, strength: air.lamp * 0.55 });
    }
  }
}
