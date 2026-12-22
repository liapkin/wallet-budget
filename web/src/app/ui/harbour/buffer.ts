/** A small frame buffer of art pixels with ordered dithering and light. No smoothing anywhere. */

/** A packed opaque colour, as ImageData stores it on a little-endian machine (ABGR). */
export type Colour = number;

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const dither = (x: number, y: number) => BAYER[(y & 3) * 4 + (x & 3)]!;

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Repeatable noise in [0, 1), so nothing moves between frames. */
export function rnd(i: number): number {
  const v = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

const parsed = new Map<string, Colour>();

/** '#rrggbb' to a packed colour. */
export function colour(hex: string): Colour {
  let value = parsed.get(hex);
  if (value === undefined) {
    value = (255 << 24) | (parseInt(hex.slice(5, 7), 16) << 16) | (parseInt(hex.slice(3, 5), 16) << 8) | parseInt(hex.slice(1, 3), 16);
    parsed.set(hex, value);
  }
  return value;
}

export function mix(a: Colour, b: Colour, k: number): Colour {
  const r = a & 255;
  const g = (a >> 8) & 255;
  const blue = (a >> 16) & 255;
  return (
    (255 << 24)
    | (((blue + (((b >> 16) & 255) - blue) * k) & 255) << 16)
    | (((g + (((b >> 8) & 255) - g) * k) & 255) << 8)
    | ((r + ((b & 255) - r) * k) & 255)
  );
}

/**
 * Draws in world coordinates; `ox` and `oy` are the world position of the top left pixel of the view.
 * Everything outside the view is dropped.
 */
export class FrameBuffer {
  ox = 0;
  oy = 0;
  w = 0;
  h = 0;
  private u: Uint32Array = new Uint32Array(0);

  attach(pixels: Uint32Array, w: number, h: number): void {
    this.u = pixels;
    this.w = w;
    this.h = h;
  }

  /** One pixel. */
  p(x: number, y: number, c: Colour): void {
    const a = (x | 0) - this.ox;
    const b = (y | 0) - this.oy;
    if (a >= 0 && b >= 0 && a < this.w && b < this.h) this.u[b * this.w + a] = c;
  }

  /** A filled rectangle. */
  r(x: number, y: number, width: number, height: number, c: Colour): void {
    const a = Math.round(x) - this.ox;
    const b = Math.round(y) - this.oy;
    const from = Math.max(0, a);
    const to = Math.min(this.w, a + width);
    if (to <= from) return;
    for (let row = Math.max(0, b); row < Math.min(this.h, b + height); row++) this.u.fill(c, row * this.w + from, row * this.w + to);
  }

  disc(x: number, y: number, radius: number, c: Colour): void {
    for (let dy = -radius; dy <= radius; dy++) {
      const half = Math.round(Math.sqrt(radius * radius + radius * 0.8 - dy * dy));
      this.r(x - half, y + dy, half * 2 + 1, 1, c);
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, c: Colour): void {
    const n = Math.max(1, Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= n; i++) this.p(Math.round(lerp(x0, x1, i / n)), Math.round(lerp(y0, y1, i / n)), c);
  }

  /** A sprite drawn from a text grid; characters missing from the palette are transparent. */
  sprite(rows: readonly string[], palette: Readonly<Record<string, Colour>>, x: number, y: number): void {
    rows.forEach((row, dy) => {
      for (let i = 0; i < row.length; i++) {
        const c = palette[row[i]!];
        if (c !== undefined) this.p(x + i, y + dy, c);
      }
    });
  }

  /** A three band sky from the top of the world down to `bottom`. */
  gradient(bottom: number, top: Colour, middle: Colour, low: Colour): void {
    const steps = 14;
    for (let row = 0; row < this.h; row++) {
      const y = row + this.oy;
      if (y >= bottom) break;
      const v = (Math.max(0, y) / bottom) * steps;
      // four dither thresholds repeat along the row
      const band = [0, 1, 2, 3].map((x) => {
        const q = Math.min(steps, Math.floor(v + dither(x, row))) / steps;
        return q < 0.55 ? mix(top, middle, q / 0.55) : mix(middle, low, (q - 0.55) / 0.45);
      });
      for (let x = 0; x < this.w; x++) this.u[row * this.w + x] = band[x & 3]!;
    }
  }

  /** A dithered round glow added on top of what is there. */
  light(x: number, y: number, radius: number, c: Colour, strength = 1): void {
    if (strength < 0.03) return;
    const a = Math.round(x) - this.ox;
    const b = Math.round(y) - this.oy;
    for (let row = Math.max(0, b - radius); row < Math.min(this.h, b + radius); row++) {
      for (let i = Math.max(0, a - radius); i < Math.min(this.w, a + radius); i++) {
        const d = 1 - Math.hypot(i - a, row - b) / radius;
        if (d <= 0) continue;
        const q = Math.min(1, Math.floor(d * strength * 5 + dither(i, row)) / 5);
        if (q <= 0) continue;
        const j = row * this.w + i;
        const under = this.u[j]!;
        const add = (shift: number) => Math.min(255, ((under >> shift) & 255) + ((c >> shift) & 255) * q * 0.62) | 0;
        this.u[j] = (255 << 24) | (add(16) << 16) | (add(8) << 8) | add(0);
      }
    }
  }

  /** The lighthouse beam: a widening fan to one side. */
  beam(x: number, y: number, length: number, direction: 1 | -1, strength: number, c: Colour): void {
    if (strength < 0.03) return;
    const a = Math.round(x) - this.ox;
    const b = y - this.oy;
    for (let d = 2; d < length; d++) {
      const half = 1 + d * 0.13;
      const i = a + d * direction;
      if (i < 0 || i >= this.w) continue;
      for (let row = Math.max(0, Math.ceil(b - half)); row < Math.min(this.h, b + half); row++) {
        const j = row * this.w + i;
        if ((1 - d / length) * strength > dither(i, row)) this.u[j] = mix(this.u[j]!, c, 0.42);
      }
    }
  }

  /** Mirrors the town above `sea` into the rows below it, rippling more the further down. */
  water(sea: number, t: number, water: Colour): void {
    const top = sea - this.oy;
    const rows = this.h - top;
    for (let y = 0; y < rows; y++) {
      const source = sea - 2 - Math.floor(y * 1.45) - this.oy;
      const shift = Math.round(Math.sin(y * 0.55 - t * 2.4) * (0.6 + y * 0.05) + Math.sin(y * 0.21 + t) * y * 0.03);
      const k = clamp(0.42 + (y / rows) * 0.35, 0, 0.92);
      for (let i = 0; i < this.w; i++) {
        this.u[(top + y) * this.w + i] = source < 0 ? water : mix(this.u[source * this.w + clamp(i + shift, 0, this.w - 1)]!, water, k);
      }
    }
    const glint = mix(water, colour('#ffffff'), 0.38);
    for (let i = 0; i < (this.w * rows) / 260; i++) {
      const y = sea + 3 + Math.floor(rnd(i) * (rows - 4));
      const length = 2 + Math.floor(rnd(i + 5) * 6 * ((y - sea) / rows + 0.3));
      if (Math.sin(t * 1.4 + i * 2) > -0.1) this.r(this.ox + Math.floor((rnd(i + 90) * this.w * 1.3 + t * 3) % (this.w + 10)) - 5, y, length, 1, glint);
    }
  }

  /** Lifts the whole view towards one colour (a lightning flash). */
  wash(c: Colour, k: number): void {
    for (let j = 0; j < this.w * this.h; j++) this.u[j] = mix(this.u[j]!, c, k);
  }
}
