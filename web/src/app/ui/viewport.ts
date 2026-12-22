import { computed, signal, Signal } from '@angular/core';

/** Live media-query flag; false where matchMedia is missing (tests, SSR). */
function media(query: string): Signal<boolean> {
  const s = signal(false);
  const mq = window.matchMedia?.(query);
  if (mq) {
    s.set(mq.matches);
    mq.addEventListener('change', (e) => s.set(e.matches));
  }
  return s; // typed read-only; tests cast to set it
}

export const narrow = media('(max-width: 800px)');
export const phone = media('(max-width: 640px)');
/** The device setting alone; most callers want `reducedMotion`. */
export const deviceReducedMotion = media('(prefers-reduced-motion: reduce)');

// "Always animate", per device. The `motion` class on <html> switches the reduced-motion CSS off.
const read = () => { try { return localStorage.getItem('motion') === '1'; } catch { return false; } };
export const alwaysAnimate = signal(read());
export const reducedMotion = computed(() => deviceReducedMotion() && !alwaysAnimate());

export const setAlwaysAnimate = (on: boolean) => {
  alwaysAnimate.set(on);
  document.documentElement.classList.toggle('motion', on);
  try { localStorage.setItem('motion', on ? '1' : '0'); } catch { /* storage unavailable: the switch still works for this session */ }
};
document.documentElement.classList.toggle('motion', alwaysAnimate());
