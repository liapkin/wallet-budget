import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, TemplateRef, afterNextRender, contentChild, effect, input, output, signal, viewChild, viewChildren } from '@angular/core';
import { burst } from './burst';
import { Icon } from './icons';
import { PipLive, type PipMood } from './pip';
import { reducedMotion } from './viewport';

export type StorySlide = { id: string; hue: number; mood: PipMood; scale?: number };

/**
 * Full-screen story: one swipeable slide per entry, closing on a coin burst. The content is one
 * `<ng-template let-slide let-active="active">`; no slides means still loading (or `failed`).
 */
@Component({
  selector: 'app-story',
  imports: [Icon, NgTemplateOutlet, PipLive],
  // ::ng-deep: these also style the projected slide content
  styles: `
    dialog { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; border-radius: 0; overflow: hidden; background: var(--surface); }
    dialog::before { display: none; }
    .track { display: flex; height: 100%; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory; scrollbar-width: none; overscroll-behavior: contain; }
    .slide { flex: 0 0 100%; scroll-snap-align: start; scroll-snap-stop: always; overflow-y: auto; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 5rem var(--sp-4); background: color-mix(in oklab, var(--hue) 34%, var(--surface)); }
    .in { margin: auto 0; display: flex; flex-direction: column; align-items: center; gap: var(--sp-4); width: 100%; max-width: 40rem; }
    :host ::ng-deep h2, :host ::ng-deep .big { font-family: var(--font-display); font-weight: 600; line-height: 1.05; margin: 0; }
    :host ::ng-deep h2 { font-size: clamp(1.75rem, 6vw, 2.5rem); }
    :host ::ng-deep .big { font-size: clamp(2.75rem, 13vw, 6rem); overflow-wrap: anywhere; }
    /* the display face draws 5 like S, so figures use the mono */
    :host ::ng-deep .num { font-family: var(--font); font-weight: 700; font-size: clamp(2.5rem, 12vw, 5.5rem); }
    :host ::ng-deep p { margin: 0; font-size: var(--fs-lg); font-weight: 700; }
    :host ::ng-deep .hide { visibility: hidden; }
    .hud { position: absolute; left: 0; right: 0; display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) var(--sp-4); }
    .head { top: env(safe-area-inset-top); }
    .foot { bottom: env(safe-area-inset-bottom); justify-content: space-between; }
    .segs { flex: 1; display: flex; gap: 4px; }
    .segs i { flex: 1; height: 6px; background: color-mix(in oklab, var(--text) 25%, transparent); }
    .segs i.done { background: var(--text); }
    button.nav { min-width: 44px; min-height: 44px; display: inline-grid; place-items: center; background: var(--surface); color: var(--text); border: 2px solid var(--text); }
    button.nav[aria-disabled='true'] { visibility: hidden; }
    .wait { margin: auto; }
  `,
  template: `
    <dialog #dialog class="full" [attr.aria-label]="label()" (close)="closed.emit()" (keydown)="key($event)">
      <div class="track" #track (scroll)="scrolled()" (pointerdown)="target = null" (touchstart)="target = null" (wheel)="target = null">
        @for (slide of slides(); track slide.id; let i = $index) {
          <section class="slide" [style.--hue]="'var(--c' + slide.hue + ')'" [inert]="i !== index()" [attr.aria-label]="'Slide ' + (i + 1) + ' of ' + slides().length">
            <div class="in">
              <app-pip-live [mood]="slide.mood" [scale]="slide.scale ?? 6" />
              <ng-container *ngTemplateOutlet="content(); context: { $implicit: slide, active: i === index() }" />
            </div>
          </section>
        } @empty {
          <div class="wait">
            @if (failed()) { <p class="err">Failed to load the story.</p> } @else { <app-pip-live mood="calm" [scale]="5" /> }
          </div>
        }
      </div>
      <div class="hud head">
        <div class="segs" aria-hidden="true">@for (slide of slides(); track slide.id; let i = $index) { <i [class.done]="i <= index()"></i> }</div>
        <button class="nav" type="button" aria-label="Close" (click)="close()"><app-icon name="x" /></button>
      </div>
      <div class="hud foot">
        <button class="nav" type="button" aria-label="Previous slide" [attr.aria-disabled]="index() === 0" (click)="go(index() - 1)"><app-icon name="chevronLeft" /></button>
        <button class="nav" type="button" aria-label="Next slide" [attr.aria-disabled]="index() >= slides().length - 1" (click)="go(index() + 1)"><app-icon name="chevronRight" /></button>
      </div>
    </dialog>
  `,
})
export class Story {
  label = input.required<string>();
  slides = input.required<StorySlide[]>();
  failed = input(false);
  closed = output<void>();
  protected content = contentChild.required(TemplateRef);
  private dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private track = viewChild.required<ElementRef<HTMLElement>>('track');
  private pips = viewChildren(PipLive);
  protected index = signal(0);
  /** Slide a button or key is scrolling to; passing slides are ignored until it arrives. */
  protected target: number | null = null;
  private celebrated = false;

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal?.());
    effect(() => {
      const i = this.index();
      this.pips()[i]?.hop();
      if (i > 0 && i === this.slides().length - 1 && !this.celebrated) {
        this.celebrated = true;
        burst(this.track().nativeElement);
      }
    });
  }

  protected scrolled() {
    const el = this.track().nativeElement;
    const i = Math.round(el.scrollLeft / (el.clientWidth || 1));
    if (this.target !== null && i !== this.target) return;
    this.target = null;
    this.index.set(i);
  }

  protected go(i: number) {
    const to = Math.max(0, Math.min(this.slides().length - 1, i));
    if (to === this.index()) return;
    this.target = to;
    this.index.set(to);
    const el = this.track().nativeElement;
    el.scrollTo?.({ left: to * el.clientWidth, behavior: reducedMotion() ? 'instant' : 'smooth' });
  }

  protected key(e: KeyboardEvent) {
    const to = { ArrowLeft: this.index() - 1, ArrowRight: this.index() + 1, Home: 0, End: this.slides().length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    this.go(to);
  }

  protected close() {
    const d = this.dialog().nativeElement;
    if (d.close) d.close();
    else this.closed.emit();
  }
}
