import { Component, ElementRef, computed, input, viewChild } from '@angular/core';
import { Px } from './pixels';
import * as S from './sprites';
import { reducedMotion } from './viewport';

const SCENES = {
  'all-clear': S.PIP_ALL_CLEAR,
  'no-records': S.PIP_NO_RECORDS,
  'no-spending': S.PIP_NO_SPENDING,
  'no-history': S.PIP_NO_HISTORY,
  'loading': S.PIP_LOADING,
};
export type PipScene = keyof typeof SCENES;

/** `<app-pip scene="all-clear" />`: Pip the pocket creature. Decorative; the message text stays next to it. */
@Component({
  selector: 'app-pip',
  imports: [Px],
  template: `<app-px [sprite]="sprite()" />`,
  styles: `:host { display: block; }`,
})
export class Pip {
  scene = input.required<PipScene>();
  protected sprite = computed(() => SCENES[this.scene()]);
}

export type PipMood = 'happy' | 'calm' | 'worried' | 'sad' | 'asleep';

const FACES: Record<PipMood, { eyes: string; mouth: string; blinks: boolean }> = {
  happy: { eyes: S.PIP_EYES_HAPPY, mouth: S.PIP_MOUTH_HAPPY, blinks: false },
  calm: { eyes: S.PIP_EYES_OPEN, mouth: S.PIP_MOUTH_CALM, blinks: true },
  worried: { eyes: S.PIP_EYES_WORRIED, mouth: S.PIP_MOUTH_WORRIED, blinks: true },
  sad: { eyes: S.PIP_EYES_SAD, mouth: S.PIP_MOUTH_SAD, blinks: true },
  asleep: { eyes: S.PIP_EYES_ASLEEP, mouth: S.PIP_MOUTH_CALM, blinks: false },
};

/** `<app-pip-live mood="happy" />`: animated Pip; call `hop()` to make it jump. Decorative. */
@Component({
  selector: 'app-pip-live',
  imports: [Px],
  host: { 'aria-hidden': 'true', '[class]': "'mood-' + mood()", '[style.--px.px]': 'scale()' },
  template: `
    <div class="stage" #stage>
      <div class="head">
        <app-px [sprite]="head" [scale]="scale()" />
        <app-px [class.open]="face().blinks" [sprite]="face().eyes" [scale]="scale()" />
        @if (face().blinks) {<app-px class="blink" [sprite]="blink" [scale]="scale()" />}
        <app-px [sprite]="face().mouth" [scale]="scale()" />
        @if (mood() === 'sad') {<app-px class="tear" [sprite]="tear" [scale]="scale()" />}
      </div>
      <app-px [sprite]="purse" [scale]="scale()" />
      @if (mood() === 'asleep') {
        @for (i of [0, 1]; track i) {<app-px class="zed" [style.--i]="i" [sprite]="zed" [scale]="scale()" />}
      }
    </div>`,
  styles: `
    :host { display: block; width: fit-content; }
    .stage { position: relative; width: calc(26 * var(--px)); height: calc(24 * var(--px)); }
    .head, app-px { position: absolute; top: 0; left: 0; }
    .head { width: 100%; height: 100%; animation: breathe 3.2s steps(1) infinite; }
    :host(.mood-asleep) .head { animation-duration: 5s; }
    .open { animation: eyes-open 4.6s steps(1) infinite; }
    .blink { opacity: 0; animation: eyes-shut 4.6s steps(1) infinite; }
    .tear { animation: drip 2.4s steps(4) infinite; }
    .zed { left: calc(19 * var(--px)); top: calc(6 * var(--px)); opacity: 0; animation: float 3s steps(6) infinite; animation-delay: calc(var(--i) * 1.5s); }
    @keyframes breathe { 50% { transform: translateY(calc(-1 * var(--px))); } }
    @keyframes eyes-open { 0% { opacity: 1; } 95% { opacity: 0; } }
    @keyframes eyes-shut { 0% { opacity: 0; } 95% { opacity: 1; } }
    @keyframes drip { 60% { opacity: 1; } 100% { transform: translateY(calc(4 * var(--px))); opacity: 0; } }
    @keyframes float { 0% { opacity: 1; } 100% { transform: translate(calc(3 * var(--px)), calc(-6 * var(--px))); opacity: 0; } }
    /* styles.css stops the animations; this places the still frame */
    @media (prefers-reduced-motion: reduce) {
      :host-context(html:not(.motion)) .zed { opacity: 1; transform: translate(calc(var(--i) * 2 * var(--px)), calc(var(--i) * -5 * var(--px))); }
    }`,
})
export class PipLive {
  mood = input<PipMood>('calm');
  scale = input(3);
  private stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  protected face = computed(() => FACES[this.mood()]);
  protected head = S.PIP_HEAD;
  protected purse = S.PIP_PURSE;
  protected blink = S.PIP_EYES_BLINK;
  protected tear = S.PIP_TEAR;
  protected zed = S.ZED;

  /** One-off jump. */
  hop(): void {
    if (reducedMotion()) return;
    const up = (n: number) => ({ transform: `translateY(${-n * this.scale()}px)` });
    this.stage().nativeElement.animate?.([up(0), up(4), up(5), up(4), up(0), up(1), up(0)], { duration: 500, easing: 'ease-out' });
  }
}
