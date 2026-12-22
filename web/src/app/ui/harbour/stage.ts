/** What a living picture needs from its page: a canvas of whole art pixels, a 15 fps loop while it can be seen, and the real clock. */
import { afterNextRender, DestroyRef, inject, signal } from '@angular/core';
import { reducedMotion } from '../viewport';
import { athensClock } from './palette';

const FRAME_MS = 1000 / 15;

export class Stage {
  /** The measured box, in CSS pixels; 0 before the first render. */
  readonly width = signal(0);
  readonly height = signal(0);
  readonly clock = signal(athensClock(), { equal: (a, b) => a.tod === b.tod && a.season === b.season });
  private context: CanvasRenderingContext2D | null = null;
  private image: ImageData | null = null;
  private onScreen = true;
  private request = 0;

  /** Create as a field of a component. `step` moves the picture on by some seconds, `draw` paints it. */
  constructor(box: () => HTMLElement, private step: (dt: number) => void, private draw: () => void) {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const element = box();
      const measure = () => {
        this.width.set(element.clientWidth);
        this.height.set(element.clientHeight);
      };
      const resized = globalThis.ResizeObserver && new ResizeObserver(measure);
      resized?.observe(element);
      const seen = globalThis.IntersectionObserver && new IntersectionObserver((entries) => {
        this.onScreen = entries.at(-1)!.isIntersecting;
        this.run();
      });
      seen?.observe(element);
      const visibility = () => this.run();
      document.addEventListener('visibilitychange', visibility);
      const minute = setInterval(() => this.clock.set(athensClock()), 60_000);
      measure();
      destroyed.onDestroy(() => {
        resized?.disconnect();
        seen?.disconnect();
        document.removeEventListener('visibilitychange', visibility);
        clearInterval(minute);
        this.stop();
      });
    });
  }

  /** False where there is no canvas to draw on. */
  open(canvas: HTMLCanvasElement): boolean {
    this.context ??= canvas.getContext('2d');
    return !!this.context;
  }

  /** Sizes the canvas to `columns` x `rows` art pixels of `scale` CSS pixels each, and returns their memory. Call `open` first. */
  fit(canvas: HTMLCanvasElement, columns: number, rows: number, scale: number): Uint32Array {
    canvas.width = columns;
    canvas.height = rows;
    canvas.style.width = `${columns * scale}px`;
    canvas.style.height = `${rows * scale}px`;
    this.image = this.context!.createImageData(columns, rows);
    return new Uint32Array(this.image.data.buffer);
  }

  get ready(): boolean {
    return !!this.image;
  }

  present(): void {
    if (this.image) this.context!.putImageData(this.image, 0, 0);
  }

  /** Starts or stops the animation to match what can be seen. */
  run(): void {
    if (!this.context || reducedMotion() || !this.onScreen || document.visibilityState === 'hidden') return this.stop();
    if (this.request) return;
    let last = 0;
    const loop = (now: number) => {
      this.request = requestAnimationFrame(loop);
      // a little slack, or a 60 Hz screen lands on every fifth frame
      if (now - last < FRAME_MS - 4) return;
      const dt = last ? Math.min(0.2, (now - last) / 1000) : 0;
      last = now;
      this.step(dt);
      this.draw();
    };
    this.request = requestAnimationFrame(loop);
  }

  private stop(): void {
    cancelAnimationFrame(this.request);
    this.request = 0;
  }
}
