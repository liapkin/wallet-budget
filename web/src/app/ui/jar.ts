import { Component, computed, input } from '@angular/core';
import { Px } from './pixels';
import { COIN_STACK, JAR_BACK, JAR_FRONT } from './sprites';

// stacks overlap by a pixel, so six of them span the 18px interior
const MAX = 6;

/** Stacks shown for a percentage: at least one when started, the sixth only when met. */
export const jarLevel = (pct: number) => (pct <= 0 ? 0 : pct >= 100 ? MAX : Math.min(MAX - 1, Math.max(1, Math.floor((pct / 100) * MAX))));

/** `<app-jar [pct]="40" />`: a coin jar filled to a percentage. Decorative. */
@Component({
  selector: 'app-jar',
  imports: [Px],
  host: { 'aria-hidden': 'true', '[style.--px.px]': 'scale()' },
  template: `
    <app-px [sprite]="back" [scale]="scale()" />
    @for (i of coins(); track i) {
      <app-px class="coin" [style.--x]="2 + (i % 2) * 2" [style.--y]="21 - i * 3" [style.--i]="i" [sprite]="coin" [scale]="scale()" />
    }
    <app-px [sprite]="front" [scale]="scale()" />`,
  styles: `
    :host { display: block; flex: none; position: relative; width: calc(20 * var(--px)); height: calc(26 * var(--px)); }
    app-px { position: absolute; top: 0; left: 0; }
    .coin { left: calc(var(--x) * var(--px)); top: calc(var(--y) * var(--px)); animation: drop 0.4s steps(6) backwards; animation-delay: calc(var(--i) * 90ms); }
    @keyframes drop { from { transform: translateY(calc((-4 - var(--y)) * var(--px))); opacity: 0; } 30% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .coin { animation: none; } }`,
})
export class Jar {
  pct = input.required<number>();
  scale = input(3);
  protected back = JAR_BACK;
  protected front = JAR_FRONT;
  protected coin = COIN_STACK;
  protected coins = computed(() => Array.from({ length: jarLevel(this.pct()) }, (_, i) => i));
}
