/** One page's picture: what is shown, how it moves and how it is framed. */
import { clamp, FrameBuffer } from '../buffer';
import { pip } from '../boat';
import { frame, type Clock } from '../palette';
import type { Place, PlaceMood } from '../place-types';
import { birds } from '../life';
import { falling, sky } from '../sky';
import { COLUMNS, farView, SEA, type Scene } from './common';
import { cash, groceries, habits } from './quay';
import { budget, records, recurring } from './sea';
import { forecast, goals, networth } from './yard';

const SCENES: { [K in Place['kind']]: (s: Scene, place: Extract<Place, { kind: K }>) => void } = {
  networth, goals, forecast, recurring, cash, records, budget, groceries, habits,
};

export class PlaceArt {
  readonly buffer = new FrameBuffer();
  private shown: { place: Place; mood: PlaceMood; clock: Clock } | null = null;
  private t = 3;
  private hopping = 0;

  /** A view of `columns` x `rows` art pixels, centred on the scene. Spare rows go to the sky. */
  resize(columns: number, rows: number, pixels: Uint32Array): void {
    this.buffer.attach(pixels, columns, rows);
    this.buffer.ox = Math.round((COLUMNS - columns) / 2);
    this.buffer.oy = SEA + clamp(rows - 64, 18, 30) - rows;
  }

  show(place: Place, mood: PlaceMood, clock: Clock): void {
    this.shown = { place, mood, clock };
  }

  step(dt: number): void {
    this.t += dt;
    this.hopping = Math.max(0, this.hopping - dt * 1.8);
  }

  hop(): void {
    this.hopping = 1;
  }

  /** Ends the passing movement, for a still picture. */
  still(): void {
    this.hopping = 0;
  }

  render(): void {
    const { buffer: f, shown } = this;
    if (!shown || !f.w || !f.h) return;
    const { place, mood, clock } = shown;
    const under = frame(f, clock, place.kind === 'forecast' && place.weather === 'storm' ? 'overcast' : 'sun', SEA, this.t);
    const scene: Scene = {
      ...under,
      mood,
      pip: (x, y) => pip(under, x, y - Math.round(Math.sin(this.hopping * Math.PI) * 10), this.hopping > 0 ? 'happy' : mood),
    };
    // bright ridges read as stray lines across so small a night sky
    sky(under, 0.45 - under.air.star * 0.33);
    // the lighthouse page has its own light
    farView(scene, place.kind !== 'networth');
    (SCENES[place.kind] as (s: Scene, place: Place) => void)(scene, place);
    birds(under);
    falling(under, f.w / 520);
  }
}
