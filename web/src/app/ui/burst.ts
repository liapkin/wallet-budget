import { reducedMotion } from './viewport.ts';

const COINS = 14;

/** Pixel coins fly out of `origin` and fall. Decorative only. */
export function burst(origin: Element) {
  if (reducedMotion() || typeof origin.animate !== 'function') return;
  const { left, top, width, height } = origin.getBoundingClientRect();
  // A popover lives in the top layer, so the coins also show above modal dialogs.
  const layer = document.createElement('div');
  layer.popover = 'manual';
  layer.ariaHidden = 'true';
  layer.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:none;overflow:hidden;pointer-events:none;z-index:200';
  document.body.append(layer);
  layer.showPopover?.();
  const flights = Array.from({ length: COINS }, (_, i) => {
    const coin = document.createElement('i');
    const size = i % 3 ? 6 : 9;
    coin.style.cssText = `position:absolute;left:${left + width / 2}px;top:${top + height / 2}px;width:${size}px;height:${size}px;background:var(--c5);box-shadow:inset -2px -2px 0 rgb(0 0 0 / 0.25),inset 2px 2px 0 rgb(255 255 255 / 0.35)`;
    layer.append(coin);
    const x = (Math.random() - 0.5) * 180;
    const up = 30 + Math.random() * 70;
    return coin.animate(
      [
        { transform: 'translate(0, 0)', opacity: 1, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)' },
        { transform: `translate(${x * 0.6}px, ${-up}px)`, opacity: 1, offset: 0.4, easing: 'cubic-bezier(0.6, 0, 0.8, 0.4)' },
        { transform: `translate(${x}px, ${60 + Math.random() * 60}px)`, opacity: 0 },
      ],
      { duration: 650 + Math.random() * 250, fill: 'forwards' },
    ).finished;
  });
  void Promise.allSettled(flights).then(() => layer.remove());
}
