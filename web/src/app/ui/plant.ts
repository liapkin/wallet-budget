import { Component, ElementRef, computed, effect, inject, input } from '@angular/core';
import { Px } from './pixels';
import { PLANT_STAGES } from './sprites';
import { reducedMotion } from './viewport';

export const plantStage = (streak: number) => (streak >= 21 ? 4 : streak >= 7 ? 3 : streak >= 3 ? 2 : streak >= 1 ? 1 : 0);

/** `<app-plant [streak]="n" />`: grows with a habit streak. Decorative. */
@Component({
  selector: 'app-plant',
  imports: [Px],
  host: { 'aria-hidden': 'true', '[attr.data-stage]': 'stage()' },
  template: `<app-px [sprite]="sprite()" [scale]="scale()" /><app-px class="top" [class.sway]="stage() > 0" [style.--px.px]="scale()" [sprite]="sprite()" [scale]="scale()" />`,
  styles: `
    :host { display: block; position: relative; width: fit-content; transform-origin: bottom; }
    /* the mound (bottom 5 rows) stays put while the copy above it sways */
    .top { position: absolute; inset: 0; clip-path: inset(0 0 20% 0); }
    .sway { animation: sway 3.6s steps(1) infinite; }
    :host:has(.sway) app-px:first-child { clip-path: inset(80% 0 0 0); }
    @keyframes sway { 50% { transform: translateX(var(--px)); } }
    @media (prefers-reduced-motion: reduce) { .sway { animation: none; } }`,
})
export class Plant {
  streak = input.required<number>();
  scale = input(3);
  protected stage = computed(() => plantStage(this.streak()));
  protected sprite = computed(() => PLANT_STAGES[this.stage()]);

  constructor() {
    const el: HTMLElement = inject(ElementRef).nativeElement;
    let prev: number | undefined;
    effect(() => {
      const s = this.stage();
      if (prev !== undefined && s > prev && !reducedMotion()) {
        el.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.25, 1.35)' }, { transform: 'scale(0.95)' }, { transform: 'scale(1)' }], { duration: 500, easing: 'ease-out' });
      }
      prev = s;
    });
  }
}
