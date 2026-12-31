/** The whole picture: what is shown, how it moves, and what a tap lands on. */
import type { HarbourSlot } from '../../../../../shared/src/harbour.ts';
import type { Mood } from '../../../../../shared/src/mood.ts';
import { boat, crew, feet, pipAt, type Boat } from './boat';
import { clamp, colour, FrameBuffer, lerp } from './buffer';
import { garlands, hill, quay, beside } from './land';
import { tallLayout, wideLayout, type Layout } from './layout';
import { birds, quayLife, seaLife } from './life';
import { beams, lampRow, lighthouse, rocks } from './lighthouse';
import { frame, WHITE, type Clock } from './palette';
import { falling, sky } from './sky';
import { emptyPlot, house, nameSign, signAt, site, terrace, type Glow, type Lot } from './town';

export type Picture = {
  slots: readonly HarbourSlot[];
  /** The house Pip stays by, 0 = January. */
  selected: number;
  weather: Mood['weather'];
  pip: Mood['pip'];
  clock: Clock;
  /** The lighthouse's reach, 0..1. */
  reach: number;
  /** Pennants on Pip's boat. */
  pennants?: number;
};

export type Hit = { kind: 'house'; index: number } | { kind: 'lighthouse' } | { kind: 'boat' } | null;

const SCORE = { good: 1, tight: 2 / 3, over: 1 / 3, red: 0 };
const REACH_UNKNOWN = 0.6;
/** Height of a roof above its walls. */
const ROOF = 16;

/** How far the light carries: the average look of the finished months. */
export function reachOf(slots: readonly HarbourSlot[]): number {
  const scores = slots.flatMap((s) => (s.look === 'site' || s.look === 'empty' ? [] : [SCORE[s.look]]));
  return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : REACH_UNKNOWN;
}

export class HarbourScene {
  readonly buffer = new FrameBuffer();
  private layout: Layout = wideLayout();
  private lots: Lot[] = [];
  /** Top row of the view while it shows the quay. */
  private top = 0;
  /** Top row of the view now, and where it is gliding to. */
  private view = 0;
  private viewTarget = 0;
  /** The month Pip was last sent to. */
  private visited = -1;
  private picture: Picture | null = null;
  private t = 3;
  private flashing = 0;
  private boat: Boat = { x: 90, y: 0, direction: 1, hop: 0, mood: 'calm', ashore: null, from: { x: 90, y: 0 }, leap: 1 };
  private target = 90;
  /** Set until Pip has been placed, so that it starts beside its house instead of rowing there. */
  private adrift = true;

  /** A view of `columns` x `rows` art pixels, `below` of them under the quay line. `newest`: the running month, 0 = January. */
  resize(shape: 'tall' | 'wide', columns: number, rows: number, below: number, newest: number, pixels: Uint32Array): void {
    const layout = shape === 'tall' ? tallLayout(newest) : wideLayout();
    const moved = layout.width !== this.layout.width;
    this.layout = layout;
    this.buffer.attach(pixels, columns, rows);
    this.buffer.ox = Math.round((layout.width - columns) / 2);
    this.top = layout.sea + below - rows;
    this.lots = layout.spots.map((spot, i): Lot => ({ ...(this.lots[i] ?? { look: 'empty', progress: null, lit: 0, pop: 1 }), ...spot }));
    this.boat.y = layout.sea + 28;
    if (moved) this.adrift = true;
    this.place();
    // a new size is a new view, not a glide
    this.buffer.oy = this.view = this.viewTarget;
  }

  show(picture: Picture): void {
    const first = !this.picture;
    this.picture = picture;
    this.boat.mood = picture.pip;
    this.place(first);
  }

  private place(first = false): void {
    const picture = this.picture;
    if (!picture || !this.lots.length) return;
    picture.slots.forEach((slot, i) => {
      const lot = this.lots[i]!;
      const look = slot.look === 'site' ? slot.level : slot.look;
      if (lot.look !== look && !first && !this.adrift) lot.pop = 0;
      lot.look = look;
      lot.progress = slot.look === 'site' ? slot.day / slot.days : null;
    });
    const lot = this.lots[picture.selected]!;
    const floor = this.layout.sea - 6 - lot.e;
    // houses up the hill are reached on foot; the boat waits at the quay
    if (this.visited !== picture.selected) {
      // from quay to quay Pip stays in the boat and rows
      if (lot.e || this.boat.ashore) {
        this.boat.from = feet(this.boat);
        this.boat.leap = 0;
      }
      this.visited = picture.selected;
    }
    this.boat.ashore = lot.e ? { x: this.clearEnd(lot), y: floor } : null;
    // a short view moves up the hill to keep the viewed house in it
    this.viewTarget = Math.min(this.top, Math.max(0, floor - lot.h - 26));
    this.target = this.home();
    if (this.adrift) this.moor();
    this.adrift = false;
  }

  /** The end of a terrace, x - 5 to x + 38, where the roofs of the row below hide Pip least. */
  private clearEnd(lot: Lot): number {
    const roofs = this.lots.filter((l) => l.e < lot.e && l.e + l.h + ROOF > lot.e).map((l) => l.x + 17);
    const room = (x: number) => Math.min(...roofs.map((roof) => Math.abs(roof - x)));
    // the narrowest phone cuts 4 columns off the left of the world
    const [left, right] = [Math.max(lot.x + 9, 17), lot.x + 25];
    return room(left) > room(right) ? left : right;
  }

  private home(): number {
    if (this.boat.ashore) return this.boat.x;
    return clamp(this.lots[this.picture!.selected]!.x + 16, 30, this.layout.width - 30);
  }

  /** Puts Pip straight beside its house and ends every passing movement, for a still picture. */
  moor(): void {
    if (!this.picture || !this.lots.length) return;
    this.target = this.boat.x = this.home();
    this.boat.hop = 0;
    this.boat.leap = 1;
    this.buffer.oy = this.view = this.viewTarget;
    this.flashing = 0;
    for (const lot of this.lots) lot.pop = 1;
  }

  step(dt: number): void {
    if (!this.picture) return;
    this.t += dt;
    this.flashing = Math.max(0, this.flashing - dt * 0.4);
    this.boat.hop = Math.max(0, this.boat.hop - dt * 1.5);
    this.boat.leap = Math.min(1, this.boat.leap + dt * 1.8);
    this.view = lerp(this.view, this.viewTarget, Math.min(1, dt * 7));
    this.buffer.oy = Math.round(this.view);
    // Pip rows only when another month is opened, so movement always means something
    const gap = this.target - this.boat.x;
    if (gap) {
      this.boat.direction = gap > 0 ? 1 : -1;
      this.boat.x += this.boat.direction * Math.min(Math.abs(gap), dt * clamp(Math.abs(gap) * 0.8, 6, 90));
    }
    for (const [i, lot] of this.lots.entries()) {
      lot.pop = Math.min(1, lot.pop + dt * 1.7);
      const near = (this.boat.ashore ? i === this.picture.selected : Math.abs(lot.x + 16 - this.boat.x) < 26) && (lot.look === 'over' || lot.look === 'red');
      lot.lit = lerp(lot.lit, near ? 1 : 0, Math.min(1, dt * (near ? 1.8 : 0.5)));
    }
  }

  flash(): void {
    this.flashing = 1;
  }

  hop(): void {
    this.boat.hop = 1;
  }

  render(): void {
    const picture = this.picture;
    const { buffer: f, layout, lots } = this;
    if (!picture || !f.w || !f.h) return;
    const scene = frame(f, picture.clock, picture.weather, layout.sea, this.t);
    const glows: Glow[] = [];

    sky(scene);
    hill(scene, layout, lots, glows);
    // the highest lots first, so the lower ones stand in front
    for (const i of this.backToFront()) {
      const lot = lots[i]!;
      terrace(scene, lot);
      if (lot.progress === null) beside(scene, lot, i, glows);
      if (lot.progress !== null) site(scene, lot, i);
      else if (lot.look === 'empty') emptyPlot(scene, lot);
      else house(scene, lot, i, glows);
      // behind the roofs of the row below, like the terrace Pip stands on
      if (this.boat.ashore && this.boat.leap === 1 && i === picture.selected) crew(scene, this.boat);
    }
    quay(scene, layout.width);
    garlands(scene, lots, glows);
    quayLife(scene, lots);
    lighthouse(scene, layout.lighthouse, this.flashing, glows);
    for (const g of glows) {
      if (g.radius) f.light(g.x, g.y, g.radius, colour(g.colour), g.strength);
      else f.p(g.x, g.y, colour(g.colour));
    }
    beams(scene, layout.lighthouse, picture.reach, this.flashing);
    f.water(layout.sea, this.t, colour(scene.air.sea));
    rocks(scene, layout.lighthouse);
    seaLife(scene, layout.width, layout.lighthouse);
    lots.forEach((lot, i) => nameSign(scene, lot, i, i === picture.selected));
    boat(scene, this.boat, picture.pennants);
    birds(scene);
    falling(scene);
    if (picture.weather === 'storm' && this.t % 11 < 0.15) f.wash(WHITE, 0.22);
  }

  private backToFront(): number[] {
    return [...this.lots.keys()].sort((a, b) => this.lots[b]!.e - this.lots[a]!.e);
  }

  /** What is at this pixel of the view. Empty plots are not there to be tapped. */
  hit(column: number, row: number): Hit {
    const x = column + this.buffer.ox;
    const y = row + this.buffer.oy;
    const sea = this.layout.sea;
    const pip = pipAt(this.boat);
    if (x >= pip.x - 8 && x < pip.x + pip.width + 8 && y >= pip.y && y < pip.y + pip.height + 6) return { kind: 'boat' };
    if (Math.abs(x - this.layout.lighthouse) < 13 && y > lampRow(sea) - 14 && y < sea + 9) return { kind: 'lighthouse' };
    const sign = this.lots.findIndex((lot) => {
      const at = signAt(lot, sea);
      return x >= at.x - 2 && x < at.x + 17 && y >= at.y - 2 && y < at.y + 9;
    });
    const index = sign >= 0 ? sign : this.backToFront().reverse().find((i) => {
      const lot = this.lots[i]!;
      const floor = sea - 6 - lot.e;
      return x > lot.x - 5 && x < lot.x + 38 && y < floor + 10 && y > floor - lot.h - 18;
    });
    return index === undefined || this.lots[index]!.look === 'empty' ? null : { kind: 'house', index };
  }

  /** Pip's box in view pixels, for the button laid over it. */
  pipBox(): { x: number; y: number; width: number; height: number } {
    const at = pipAt(this.boat);
    return { ...at, x: at.x - this.buffer.ox, y: at.y - this.buffer.oy };
  }
}
