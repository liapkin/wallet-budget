import { afterRenderEffect, Component, computed, ElementRef, input, viewChild } from '@angular/core';
import { hidden } from '../privacy';
import { reducedMotion } from '../viewport';
import type { Place, PlaceMood } from './place-types';
import { PlaceArt } from './places/art';
import { Stage } from './stage';

/** CSS pixels per art pixel, before rounding to whole device pixels; a wide frame is drawn larger so the scene fills it. */
const SCALE = { narrow: 2, wide: 3 };
const WIDE = 860;
/** Art pixels a scene needs across; a narrower box gets smaller art pixels. */
const MIN_COLUMNS = 160;
const LABELS: Record<Place['kind'], string> = {
  networth: 'Pip building a lighthouse.',
  goals: 'Pip building a ship in the yard.',
  forecast: "Pip in the crow's nest, watching the weather.",
  recurring: 'Pip meeting the ferries at the pier.',
  cash: 'Pip with coins on the quay.',
  records: 'Pip fishing for receipts.',
  budget: "Pip's cargo boat.",
  groceries: "Pip's market stall.",
  habits: 'Pip under a row of seven lanterns.',
};
/** What stands in for pictures drawn from amounts while privacy is on. */
const NEUTRAL: Partial<Record<Place['kind'], Place>> = {
  networth: { kind: 'networth', height: 0.5 },
  goals: { kind: 'goals', progress: 0.5 },
  forecast: { kind: 'forecast', weather: 'cloud' },
  recurring: { kind: 'recurring', days: [] },
  cash: { kind: 'cash', stacks: 3 },
  budget: { kind: 'budget', load: 0.6 },
};

/** `<app-place [place]="{ kind: 'cash', stacks: 3 }" mood="calm" message="..." sub="..." />`: Pip at work on one page. */
@Component({
  selector: 'app-place',
  template: `
    <div class="picture" #box><canvas #canvas role="img" [attr.aria-label]="label()" (click)="hop()"></canvas></div>
    <div class="say">
      <p>{{ text().message }}</p>
      @if (text().sub) { <small>{{ text().sub }}</small> }
    </div>`,
  styles: `
    /* one framed piece like the harbour on Month, the same on every page */
    :host { display: block; container-type: inline-size; margin-bottom: var(--sp-4); overflow: hidden; border: 3px solid #2a2320; border-radius: var(--r); background: var(--surface); color: var(--text); }
    .picture { position: relative; height: 164px; overflow: hidden; background: var(--surface-2); }
    canvas { position: absolute; left: 0; top: 0; display: block; image-rendering: pixelated; cursor: pointer; touch-action: manipulation; }
    .say { display: flex; flex-direction: column; justify-content: center; min-height: 4.75rem; box-sizing: border-box; padding: var(--sp-3) var(--sp-4); border-top: 3px solid #2a2320; }
    @container (min-width: ${WIDE}px) { .picture { height: 228px; } }
    /* a phone on its side has no room for the picture */
    @media (max-height: 500px) and (orientation: landscape) { .picture { display: none; } .say { min-height: 0; border-top: 0; } }
    p { margin: 0; font-weight: 700; font-size: var(--fs-lg); line-height: 1.35; text-wrap: balance; }
    small { display: block; margin-top: var(--sp-1); color: var(--muted); font-size: var(--fs-sm); text-wrap: pretty; }
  `,
})
export class PlaceScene {
  place = input.required<Place>();
  mood = input<PlaceMood>('calm');
  message = input.required<string>();
  sub = input('');

  private secret = computed(() => hidden() && NEUTRAL[this.place().kind]);
  protected text = computed(() => {
    if (this.secret()) return { message: 'Amounts are hidden.', sub: 'Pip is keeping the numbers safe.' };
    // the other pages keep their message; the line under it could carry an amount
    return { message: this.message(), sub: hidden() ? '' : this.sub() };
  });
  protected label = computed(() => LABELS[this.place().kind]);

  private box = viewChild.required<ElementRef<HTMLElement>>('box');
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private art = new PlaceArt();
  private stage = new Stage(() => this.box().nativeElement, (dt) => this.art.step(dt), () => this.draw());

  constructor() {
    // a new size, then a new picture; each redraws
    afterRenderEffect(() => {
      const width = this.stage.width();
      const height = this.stage.height();
      if (width && height) this.resize(width, height);
    });
    afterRenderEffect(() => {
      const secret = this.secret();
      this.art.show(secret || this.place(), secret ? 'calm' : this.mood(), this.stage.clock());
      if (reducedMotion()) this.art.still();
      this.draw();
      this.stage.run();
    });
  }

  private resize(width: number, height: number): void {
    const canvas = this.canvas().nativeElement;
    if (!this.stage.open(canvas)) return;
    const ratio = window.devicePixelRatio || 1;
    // whole device pixels per art pixel, so every art pixel is the same size
    const scale = Math.max(1, Math.min(Math.round((width < WIDE ? SCALE.narrow : SCALE.wide) * ratio), Math.floor((width * ratio) / MIN_COLUMNS))) / ratio;
    const columns = Math.ceil(width / scale);
    const rows = Math.ceil(height / scale);
    this.art.resize(columns, rows, this.stage.fit(canvas, columns, rows, scale));
    this.draw();
  }

  private draw(): void {
    if (!this.stage.ready) return;
    this.art.render();
    this.stage.present();
  }

  protected hop(): void {
    if (!reducedMotion()) this.art.hop();
  }
}
