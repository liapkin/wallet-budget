/** The lighthouse, its rocks and its beam. The beam reaches further the better the finished months went. */
import { clamp, colour, mix } from './buffer';
import { SHADE, WHITE, type Frame } from './palette';
import type { Glow } from './town';

const towerHeight = (sea: number) => clamp(sea - 46, 50, 80);
/** Row of the lamp. */
export const lampRow = (sea: number) => sea - 12 - towerHeight(sea) - 7;

export function lighthouse(frame: Frame, x: number, flash: number, glows: Glow[]): void {
  const { f, air, season, tint } = frame;
  const b = frame.sea - 12;
  const height = towerHeight(frame.sea);
  const lit = colour('#ffd278');

  // the headland
  for (let j = 0; j < 12; j++) {
    const width = 66 - j * 3 - (j > 7 ? (j - 7) * 5 : 0);
    const rock = j > 9 ? (season === 0 ? '#ffffff' : '#a59ba6') : j % 4 === 3 ? '#6f667c' : '#867c90';
    f.r(x - (width >> 1) + (j % 3), frame.sea - j, width, 1, tint(rock, j > 9 ? 0.5 : 1));
  }

  // the keeper's chapel
  f.r(x - 28, b - 10, 19, 11, tint('#fffaf0', 0.8));
  f.r(x - 12, b - 10, 3, 11, tint('#bdb8d4'));
  f.disc(x - 20, b - 11, 5, tint('#2f6fc0', 0.8));
  f.r(x - 28, b - 10, 19, 1, tint('#fffaf0', 0.8));
  f.r(x - 25, b - 6, 4, 7, tint('#2f6fc0'));
  f.r(x - 18, b - 6, 4, 4, mix(tint('#5c89b4'), lit, air.lamp));
  glows.push({ x: x - 16, y: b - 4, radius: 12, colour: '#ff9a3c', strength: air.lamp * 0.5 });

  // the striped tower
  for (let y = 0; y < height; y++) {
    const width = 21 - Math.floor((y / height) * 8);
    const stripe = Math.floor(y / (height / 6)) % 2 ? '#fff3e0' : '#d9503f';
    const left = x - (width >> 1);
    const paint = tint(stripe, 0.85);
    f.r(left, b - y, width, 1, paint);
    f.r(left, b - y, 2, 1, mix(paint, WHITE, 0.35));
    f.r(left + width - 5, b - y, 5, 1, mix(paint, SHADE, 0.3));
    f.p(left + width - 6, b - y, y % 2 ? mix(tint(stripe), SHADE, 0.3) : paint);
  }
  f.r(x - 3, b - 10, 7, 11, tint('#5a3a4a'));
  f.r(x - 2, b - 9, 5, 10, tint('#2f6f6a'));
  for (let i = 1; i < 4; i++) {
    const y = b - Math.round(height * (0.12 + i * 0.22));
    f.r(x - 2, y - 5, 5, 6, tint('#5a3a4a'));
    f.r(x - 1, y - 4, 3, 4, mix(tint('#7fa3c8'), lit, air.lamp));
    glows.push({ x, y: y - 2, radius: 9, colour: '#ff9a3c', strength: air.lamp * 0.45 });
  }

  // gallery, lantern and cap
  const y = b - height;
  const iron = tint('#33385c');
  f.r(x - 9, y - 1, 19, 2, iron);
  for (let i = 0; i < 7; i++) f.p(x - 9 + i * 3, y - 3, iron);
  f.r(x - 9, y - 4, 19, 1, iron);
  f.r(x - 5, y - 12, 11, 11, mix(tint('#cfe6f2'), colour('#fff0b0'), Math.max(air.lamp, 0.25, flash)));
  f.r(x - 1, y - 11, 3, 9, colour('#fffbe0'));
  f.r(x - 5, y - 12, 1, 11, iron);
  f.r(x + 5, y - 12, 1, 11, iron);
  f.r(x - 7, y - 14, 15, 2, tint('#d9503f'));
  f.r(x - 5, y - 16, 11, 2, tint('#d9503f'));
  f.r(x - 3, y - 18, 7, 2, tint('#b8402f'));
  f.r(x, y - 22, 1, 4, iron);
  if (season === 0) f.r(x - 5, y - 17, 11, 1, tint('#ffffff', 0.4));
}

export function beams(frame: Frame, x: number, reach: number, flash: number): void {
  const { f, air, t } = frame;
  const y = lampRow(frame.sea);
  const swing = Math.cos(t * 0.55);
  const strength = 0.1 + air.lamp * 0.6 + flash * 0.5;
  const length = (90 + reach * 260) * (1 + flash * 0.5) * Math.abs(swing);
  const beam = colour('#fff0b0');
  f.beam(x, y, length, swing > 0 ? 1 : -1, strength, beam);
  f.beam(x, y, length * 0.45, swing > 0 ? -1 : 1, strength * 0.6, beam);
  f.light(x, y, 24 + Math.round((1 - Math.abs(swing)) * 16 + flash * 20), colour('#ffd98a'), 0.2 + air.lamp * 0.6 + flash * 0.4);
}

export function rocks(frame: Frame, x: number): void {
  const { f, air, t, tint } = frame;
  const sea = frame.sea;
  for (const [dx, y, width, height] of [[-34, 0, 14, 4], [-22, 0, 20, 6], [-4, 0, 22, 5], [16, 0, 18, 4]] as const) {
    f.r(x + dx, sea + y, width, height, tint('#746a80'));
    f.r(x + dx + 1, sea + y, width - 3, 1, tint('#a59ba6'));
    f.r(x + dx + 2, sea + height, width - 4, 1, tint('#564e68'));
    f.r(x + dx - 1 + Math.round(Math.sin(t * 1.6 + dx)), sea + height + 1, width + 1, 1, mix(colour(air.sea), WHITE, 0.55));
  }
}
