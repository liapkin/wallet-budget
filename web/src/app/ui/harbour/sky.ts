/** Behind and in front of the town: sun or moon, clouds, far hills, and what falls from the sky. */
import type { Mood } from '../../../../../shared/src/mood.ts';
import { colour, mix, rnd } from './buffer';
import { WHITE, type Frame } from './palette';

const CLOUDS: Record<Mood['weather'], number> = { sun: 2, cloud: 5, overcast: 9, rain: 9, storm: 11 };
const gloomy = (weather: Mood['weather']) => weather === 'overcast' || weather === 'rain' || weather === 'storm';

/** `snow`: how white the winter ridges are. */
export function sky(frame: Frame, snow = 0.45): void {
  const { f, air, sea } = frame;
  f.gradient(sea + 2, colour(air.top), colour(air.mid), colour(air.low));
  if (!gloomy(frame.weather)) orb(frame);
  clouds(frame);
  farHills(frame, snow);
}

function orb(frame: Frame): void {
  const { f, air, t } = frame;
  const x = f.ox + Math.round(f.w * air.ox);
  const y = Math.round(f.oy + (frame.sea - f.oy) * air.oy);
  const disc = colour(air.orb);
  f.light(x, y, 30, disc, 0.5);
  f.disc(x, y, 8, disc);
  if (air.star > 0.5) {
    const crater = colour('#d6cba8');
    f.disc(x - 3, y - 2, 1, crater);
    f.disc(x + 3, y + 2, 1, crater);
    f.p(x + 1, y - 5, crater);
  }
  for (let i = 0; i < 60 * Math.max(1, f.w / 260); i++) {
    if (air.star * (0.5 + 0.6 * Math.sin(t + i * 3)) <= 0.42) continue;
    f.p(f.ox + rnd(i) * f.w, f.oy + rnd(i + 40) * (frame.sea - f.oy) * 0.7, colour(i % 4 ? '#fff3d6' : '#a9b8ff'));
  }
}

function clouds(frame: Frame): void {
  const { f, air, t, weather } = frame;
  const lit = mix(WHITE, colour(air.low), 0.35);
  let body = mix(lit, colour(air.mid), 0.25 + air.star * 0.5);
  let top = lit;
  if (gloomy(weather)) {
    top = mix(colour(air.mid), WHITE, weather === 'storm' ? 0.12 : 0.3);
    body = mix(colour(air.mid), WHITE, weather === 'storm' ? 0.02 : 0.14);
  }
  const shade = mix(body, colour(air.top), 0.35);
  const sky = frame.sea - f.oy;
  for (let i = 0; i < CLOUDS[weather] * Math.max(1, f.w / 300); i++) {
    const x = f.ox + Math.floor((rnd(i + 3) * f.w * 1.5 + t * (1.5 + (i % 4) * 0.6)) % (f.w + 70)) - 35;
    const y = f.oy + Math.floor(sky * (0.08 + rnd(i + 8) * 0.34));
    for (const [dx, dy, length] of [[6, -6, 10], [2, -4, 20], [-3, -2, 32], [-8, 0, 44]] as const) f.r(x + dx, y + dy, length, 2, dy > -3 ? body : top);
    f.r(x - 5, y + 2, 36, 1, shade);
  }
}

/** Two ranges, the nearer one higher up the parallax. */
function farHills(frame: Frame, snow: number): void {
  const { f, air, season, sea } = frame;
  for (const [k, y, amplitude, hex] of [[0.85, 0.72, 11, air.far], [0.68, 0.84, 8, air.near]] as const) {
    const c = colour(hex);
    for (let i = 0; i < f.w; i++) {
      const q = i + f.ox * (1 - k);
      const top = Math.round(sea * y + Math.sin(q * 0.028 + k * 30) * amplitude + Math.sin(q * 0.083) * amplitude * 0.3);
      f.r(f.ox + i, top, 1, sea - top, c);
      if (season === 0 && k > 0.8) f.r(f.ox + i, top, 1, 2, mix(c, WHITE, snow));
    }
  }
}

/** Rain when the month's weather says so, else what the season brings: snow, petals, motes, leaves. */
export function falling(frame: Frame, amount = Math.max(1, frame.f.w / 260)): void {
  if (frame.weather === 'rain' || frame.weather === 'storm') return rain(frame);
  const { f, season, t } = frame;
  const count = [90, 34, 9, 32][season]! * amount;
  const colours = [['#ffffff'], ['#ffb3cb', '#ffe0ea'], ['#fff3a8'], ['#e08a30', '#c8502e', '#ecbd45']][season]!;
  const speed = season === 0 ? 15 : season === 2 ? -3 : 11;
  for (let i = 0; i < count; i++) {
    const y = f.oy + Math.floor((((rnd(i) * f.h + t * speed * (0.7 + rnd(i + 2) * 0.6)) % f.h) + f.h) % f.h);
    const x = f.ox + Math.floor((((rnd(i + 60) * f.w + Math.sin(t + i) * 5 + t * (season === 3 ? 9 : 3)) % f.w) + f.w) % f.w);
    const c = colour(colours[i % colours.length]!);
    f.p(x, y, c);
    if (season !== 2 && i % 3 === 0) f.p(x + 1, y + (season % 2 && Math.sin(t * 4 + i) > 0 ? 1 : 0), c);
  }
}

function rain(frame: Frame): void {
  const { f, air, t, weather } = frame;
  const storm = weather === 'storm';
  const c = mix(colour(air.low), colour('#e8f4ff'), 0.7);
  const count = (storm ? 190 : 100) * Math.max(1, f.w / 260);
  for (let i = 0; i < count; i++) {
    const y = f.oy + Math.floor((rnd(i) * f.h + t * (storm ? 190 : 140)) % f.h);
    const x = f.ox + Math.floor((((rnd(i + 60) * f.w - t * (storm ? 40 : 20)) % f.w) + f.w) % f.w);
    for (let j = 0; j < (storm ? 5 : 3); j++) f.p(x - (j >> 1), y + j, c);
  }
}
