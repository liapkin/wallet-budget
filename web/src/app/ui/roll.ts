import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { fmt } from '../format.ts';
import { hidden } from './privacy.ts';
import { reducedMotion } from './viewport.ts';

const MS = 450;

/** `<app-roll [cents]="n" />`: the formatted amount, counting to each new value. */
@Component({
  selector: 'app-roll',
  // The counting text is CSS content, so textContent and screen readers only ever get the final value.
  template: `@if (shown() === null) {{{ fmt(cents()) }}} @else {<span class="sr">{{ fmt(cents()) }}</span><span class="run" aria-hidden="true" [attr.data-v]="fmt(shown()!)"></span>}`,
  styles: `
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .run::before { content: attr(data-v); }
  `,
})
export class Roll {
  cents = input.required<number>();
  protected fmt = fmt;
  /** Value on screen while counting; null at rest. */
  protected shown = signal<number | null>(null);
  private at = 0;
  private frame = 0;

  constructor() {
    effect(() => {
      const to = this.cents();
      const instant = reducedMotion() || hidden();
      untracked(() => this.count(to, instant));
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frame));
  }

  private count(to: number, instant: boolean) {
    cancelAnimationFrame(this.frame);
    const from = this.at;
    if (instant || from === to) {
      this.at = to;
      this.shown.set(null);
      return;
    }
    let start: number | undefined;
    const step = (now: number) => {
      start ??= now;
      const k = Math.min(1, (now - start) / MS);
      this.at = k < 1 ? Math.round(from + (to - from) * (1 - (1 - k) ** 3)) : to;
      this.shown.set(k < 1 ? this.at : null);
      if (k < 1) this.frame = requestAnimationFrame(step);
    };
    this.shown.set(from);
    this.frame = requestAnimationFrame(step);
  }
}
