import { afterRenderEffect, Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import type { HarbourSlot } from '../../../../../shared/src/harbour.ts';
import type { Mood } from '../../../../../shared/src/mood.ts';
import { monthLabel } from '../../format';
import { hidden } from '../privacy';
import { phone, reducedMotion } from '../viewport';
import { HarbourScene, reachOf, type Picture } from './scene';
import { Stage } from './stage';

/** CSS pixels per art pixel, before rounding to whole device pixels. */
const SCALE = 2;
const COLLAPSED_HEIGHT = 230;
/** Art pixels each layout needs to show the whole town. */
const WIDE = { columns: 376, rows: 224 };
const TALL = { columns: 188, rows: 242 };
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
    </div>
    <div class="say">
      <div>
        <p>{{ text().message }}</p>
        @if (text().sub) { <small>{{ text().sub }}</small> }
      </div>
      <button type="button" class="extent" [attr.aria-expanded]="expanded()" (click)="toggle()">{{ expanded() ? 'Smaller' : 'Bigger' }}</button>
    </div>`,
  styles: `
    /* one framed piece: the picture, and what Pip says about it */
    :host { display: block; margin-bottom: var(--sp-4); overflow: hidden; border: 3px solid #2a2320; border-radius: var(--r); background: var(--surface); color: var(--text); }
    .scene { position: relative; min-height: ${COLLAPSED_HEIGHT}px; overflow: hidden; background: var(--surface-2); }
    canvas { display: block; image-rendering: pixelated; cursor: pointer; touch-action: manipulation; }
    .pip { position: absolute; left: 0; top: 0; width: 52px; height: 48px; padding: 0; min-height: 0; border: 0; background: none; box-shadow: none; }
    .pip:focus-visible { outline: 3px solid #fffaf0; }
    /* room for two lines and two more, so the page below stays put from month to month */
    .say { display: flex; align-items: center; gap: var(--sp-3); box-sizing: border-box; min-height: 7.75rem; padding: var(--sp-3) var(--sp-4); border-top: 3px solid #2a2320; }
    .say > div { flex: 1; min-width: 0; }
    .extent { flex: none; font-size: var(--fs-sm); }
    @media (min-width: 641px) { .say { min-height: 0; } }
    /* a phone on its side has no room for the picture */
    @media (max-height: 500px) and (orientation: landscape) { .scene, .extent { display: none; } .say { min-height: 0; border-top: 0; } }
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
  /** Challenge weeks won in a row: pennants on Pip's boat. */
  streak = input(0);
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
    return `${title} Pip is by the house for ${monthLabel(this.month())}. ${houses.join(', ')}.${this.streak() ? ` The boat flies a pennant for each challenge week won in a row: ${this.streak()}.` : ''}`;
  });

  private sceneBox = viewChild.required<ElementRef<HTMLElement>>('scene');
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private button = viewChild.required<ElementRef<HTMLButtonElement>>('pip');

  private scene = new HarbourScene();
  private scale = SCALE;
  private stage = new Stage(() => this.sceneBox().nativeElement, (dt) => this.scene.step(dt), () => this.draw());

  constructor() {
    // a new size, then a new picture; each redraws
    afterRenderEffect(() => {
      const width = this.stage.width();
      const open = this.expanded();
      const newest = this.newest();
      if (width) this.resize(width, open, newest);
    });
    afterRenderEffect(() => {
      this.scene.show(this.picture());
      this.stage.width();
      this.expanded();
      if (reducedMotion()) this.scene.moor();
      this.draw();
      this.stage.run();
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
      clock: this.stage.clock(),
      reach: secret ? 0.6 : reachOf(slots),
      pennants: secret ? 0 : this.streak(),
    };
  });

  private resize(width: number, open: boolean, newest: number): void {
    const canvas = this.canvas().nativeElement;
    if (!this.stage.open(canvas)) return;
    const ratio = window.devicePixelRatio || 1;
    // whole device pixels per art pixel, so every art pixel is the same size
    let pixels = Math.round(SCALE * ratio);
    const tall = (width * ratio) / pixels < WIDE.columns;
    if (tall) pixels = Math.min(pixels, Math.floor((width * ratio) / TALL.columns));
    this.scale = Math.max(1, pixels) / ratio;
    const columns = Math.ceil(width / this.scale);
    const rows = open ? (tall ? TALL : WIDE).rows : Math.round(COLLAPSED_HEIGHT / this.scale);

    const pixelsOfView = this.stage.fit(canvas, columns, rows, this.scale);
    this.scene.resize(tall ? 'tall' : 'wide', columns, rows, open ? (tall ? 56 : 48) : 40, newest, pixelsOfView);
    if (reducedMotion()) this.scene.moor();
    this.draw();
  }

  private draw(): void {
    if (!this.stage.ready) return;
    this.scene.render();
    this.stage.present();
    const box = this.scene.pipBox();
    const style = this.button().nativeElement.style;
    style.transform = `translate(${box.x * this.scale}px, ${box.y * this.scale}px)`;
    style.width = `${box.width * this.scale}px`;
    style.height = `${box.height * this.scale}px`;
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
