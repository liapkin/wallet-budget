import { afterNextRender, afterRenderEffect, Component, computed, DestroyRef, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import type { HarbourSlot } from '../../../../../shared/src/harbour.ts';
import type { Mood } from '../../../../../shared/src/mood.ts';
import { monthLabel } from '../../format';
import { hidden } from '../privacy';
import { phone, reducedMotion } from '../viewport';
import { athensClock } from './palette';
import { HarbourScene, reachOf, type Picture } from './scene';

/** CSS pixels per art pixel, before rounding to whole device pixels. */
const SCALE = 2;
const COLLAPSED_HEIGHT = 230;
/** Art pixels each layout needs to show the whole town. */
const WIDE = { columns: 376, rows: 224 };
const TALL = { columns: 188, rows: 242 };
const FRAME_MS = 1000 / 15;
const WORDS = { good: 'within budget', tight: 'tight', over: 'over budget', red: 'spent more than earned', site: 'being built', empty: 'empty' };
const KEY = 'harbour-expanded';
/** The choice made on this device; null before one. */
const remembered = () => { try { const v = localStorage.getItem(KEY); return v === null ? null : v === '1'; } catch { return null; } };

/**
 * `<app-harbour [state]="mood" [months]="slots" month="2026-03" message="..." (pick)="..." />`: a house for each month of
 * the year, and Pip by the viewed one. With privacy on it shows nothing about money.
 */
@Component({
  selector: 'app-harbour',
  template: `
    <div class="scene" #scene>
      <canvas #canvas role="img" [attr.aria-label]="label()" (click)="tap($event)"></canvas>
      <button #pip type="button" class="pip" aria-label="Pip" (click)="hop()"></button>
      <button type="button" class="extent" [attr.aria-expanded]="expanded()" (click)="toggle()">{{ expanded() ? 'Show less' : 'Show the whole town' }}</button>
    </div>
    <div class="say">
      <p>{{ text().message }}</p>
      @if (text().sub) { <small>{{ text().sub }}</small> }
    </div>`,
  styles: `
    :host { display: block; margin-bottom: var(--sp-4); }
    .scene { position: relative; min-height: ${COLLAPSED_HEIGHT}px; overflow: hidden; border: 3px solid #2a2320; border-radius: var(--r); background: var(--surface-2); box-sizing: content-box; }
    canvas { display: block; image-rendering: pixelated; cursor: pointer; touch-action: manipulation; }
    .pip { position: absolute; left: 0; top: 0; width: 52px; height: 48px; padding: 0; min-height: 0; border: 0; background: none; box-shadow: none; }
    .pip:focus-visible { outline: 3px solid #fffaf0; }
    .extent { position: absolute; bottom: 6px; right: 6px; min-height: 32px; padding: 0 var(--sp-2); font-size: var(--fs-xs); background: var(--surface); color: var(--text); border: 2px solid #2a2320; }
    .say { position: relative; width: fit-content; max-width: min(560px, 100% - 12px); box-sizing: border-box; margin: 14px 6px 6px;
      background: var(--surface); color: var(--text); border: 3px solid #2a2320; box-shadow: 0 0 0 3px var(--surface), 0 0 0 6px #2a2320; border-radius: 3px; padding: var(--sp-3) var(--sp-4); }
    .say::before { content: ''; position: absolute; left: 40px; top: -18px; width: 18px; height: 12px; background: #2a2320; clip-path: polygon(0 100%, 100% 100%, 100% 66%, 83% 66%, 83% 33%, 66% 33%, 66% 0, 33% 0, 33% 33%, 17% 33%, 17% 66%, 0 66%); }
    /* Pip is in the right half: the bubble points there and the button keeps clear */
    .scene.right .extent { right: auto; left: 6px; }
    .scene.right + .say { margin-left: auto; }
    .scene.right + .say::before { left: auto; right: 90px; }
    p { margin: 0; font-weight: 700; font-size: var(--fs-lg); line-height: 1.35; text-wrap: balance; }
    small { display: block; margin-top: var(--sp-1); color: var(--muted); font-size: var(--fs-sm); text-wrap: pretty; }
  `,
})
export class Harbour {
  state = input.required<Mood>();
  months = input.required<readonly HarbourSlot[]>();
  /** The viewed month, 'YYYY-MM'. */
  month = input.required<string>();
  message = input.required<string>();
  sub = input('');
  pick = output<string>();

  private wanted = signal(remembered());
  protected expanded = computed(() => this.wanted() ?? !phone());
  protected text = computed(() =>
    hidden() ? { message: 'Amounts are hidden.', sub: 'Pip is keeping the numbers safe.' } : { message: this.message(), sub: this.sub() },
  );
  protected label = computed(() => {
    const title = "Pip's harbour, a house for each month of the year.";
    if (hidden()) return title;
    const houses = this.months().map((s) => `${monthLabel(s.month)} ${WORDS[s.look]}`);
    return `${title} Pip is by the house for ${monthLabel(this.month())}. ${houses.join(', ')}.`;
  });

  private sceneBox = viewChild.required<ElementRef<HTMLElement>>('scene');
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private button = viewChild.required<ElementRef<HTMLButtonElement>>('pip');

  private scene = new HarbourScene();
  private context: CanvasRenderingContext2D | null = null;
  private image: ImageData | null = null;
  private scale = SCALE;
  private width = signal(0);
  private clock = signal(athensClock(), { equal: (a, b) => a.tod === b.tod && a.season === b.season });
  private onScreen = true;
  private request = 0;

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const box = this.sceneBox().nativeElement;
      const measure = () => this.width.set(box.clientWidth);
      const resized = globalThis.ResizeObserver && new ResizeObserver(measure);
      resized?.observe(box);
      const seen = globalThis.IntersectionObserver && new IntersectionObserver((entries) => {
        this.onScreen = entries.at(-1)!.isIntersecting;
        this.run();
      });
      seen?.observe(box);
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

    // a new size, then a new picture; each redraws
    afterRenderEffect(() => {
      const width = this.width();
      const open = this.expanded();
      const newest = this.newest();
      if (width) this.resize(width, open, newest);
    });
    afterRenderEffect(() => {
      this.scene.show(this.picture());
      this.width();
      this.expanded();
      if (reducedMotion()) this.scene.moor();
      this.draw();
      this.run();
    });
  }

  private newest = computed(() => this.months().findIndex((s) => s.look === 'site'));

  private picture = computed<Picture>(() => {
    const secret = hidden();
    const state = this.state();
    const slots: readonly HarbourSlot[] = secret
      ? this.months().map((s) => (s.look === 'empty' ? s : s.look === 'site' ? { ...s, level: 'good' } : { ...s, look: 'good' }))
      : this.months();
    return {
      slots,
      selected: Number(this.month().slice(5)) - 1,
      weather: secret ? 'sun' : state.weather,
      pip: secret ? 'calm' : state.pip,
      clock: this.clock(),
      reach: secret ? 0.6 : reachOf(slots),
    };
  });

  private resize(width: number, open: boolean, newest: number): void {
    this.context ??= this.canvas().nativeElement.getContext('2d');
    if (!this.context) return;
    const ratio = window.devicePixelRatio || 1;
    // whole device pixels per art pixel, so every art pixel is the same size
    let pixels = Math.round(SCALE * ratio);
    const tall = (width * ratio) / pixels < WIDE.columns;
    if (tall) pixels = Math.min(pixels, Math.floor((width * ratio) / TALL.columns));
    this.scale = Math.max(1, pixels) / ratio;
    const columns = Math.ceil(width / this.scale);
    const rows = open ? (tall ? TALL : WIDE).rows : Math.round(COLLAPSED_HEIGHT / this.scale);

    const canvas = this.canvas().nativeElement;
    canvas.width = columns;
    canvas.height = rows;
    canvas.style.width = `${columns * this.scale}px`;
    canvas.style.height = `${rows * this.scale}px`;
    this.image = this.context.createImageData(columns, rows);
    this.scene.resize(tall ? 'tall' : 'wide', columns, rows, open ? (tall ? 56 : 48) : 40, newest, new Uint32Array(this.image.data.buffer));
    if (reducedMotion()) this.scene.moor();
    this.draw();
  }

  private draw(): void {
    if (!this.context || !this.image) return;
    this.scene.render();
    this.context.putImageData(this.image, 0, 0);
    const box = this.scene.pipBox();
    const style = this.button().nativeElement.style;
    style.transform = `translate(${box.x * this.scale}px, ${box.y * this.scale}px)`;
    style.width = `${box.width * this.scale}px`;
    style.height = `${box.height * this.scale}px`;
    this.sceneBox().nativeElement.classList.toggle('right', box.x + box.width / 2 > this.image.width / 2);
  }

  /** Starts or stops the animation to match what can be seen. */
  private run(): void {
    if (!this.context || reducedMotion() || !this.onScreen || document.visibilityState === 'hidden') return this.stop();
    if (this.request) return;
    let last = 0;
    const loop = (now: number) => {
      this.request = requestAnimationFrame(loop);
      // a little slack, or a 60 Hz screen lands on every fifth frame
      if (now - last < FRAME_MS - 4) return;
      const dt = last ? Math.min(0.2, (now - last) / 1000) : 0;
      last = now;
      this.scene.step(dt);
      this.draw();
    };
    this.request = requestAnimationFrame(loop);
  }

  private stop(): void {
    cancelAnimationFrame(this.request);
    this.request = 0;
  }

  protected tap(event: MouseEvent): void {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const hit = this.scene.hit(Math.floor((event.clientX - rect.left) / this.scale), Math.floor((event.clientY - rect.top) / this.scale));
    if (hit?.kind === 'house') this.pick.emit(this.months()[hit.index]!.month);
    else if (hit?.kind === 'boat') this.hop();
    else if (hit?.kind === 'lighthouse' && !reducedMotion()) this.scene.flash();
  }

  protected hop(): void {
    if (!reducedMotion()) this.scene.hop();
  }

  protected toggle(): void {
    const open = !this.expanded();
    this.wanted.set(open);
    try { localStorage.setItem(KEY, open ? '1' : '0'); } catch { /* storage unavailable: the button still works for this visit */ }
  }
}
