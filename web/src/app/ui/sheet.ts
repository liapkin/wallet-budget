import { narrow, reducedMotion } from './viewport';

const CLOSE_PX = 90;
const FLICK = 0.5; // px per ms
const FLICK_PX = 30;

/** Phone dialogs are bottom sheets: pulling one down from its top closes it. Returns a function that stops it. */
export function sheetSwipe(root: Document = document): () => void {
  let sheet: HTMLDialogElement | null = null;
  let [x0, y0, t0, dy] = [0, 0, 0, 0];

  const start = (e: TouchEvent) => {
    sheet = null;
    const target = e.target as HTMLElement | null;
    const dialog = target?.closest?.<HTMLDialogElement>('dialog[open]');
    // full-screen dialogs are not sheets; a touch on the dialog itself may be its backdrop
    if (!narrow() || !dialog || dialog.classList.contains('full') || e.touches.length > 1) return;
    if (target!.closest('input, textarea, select, .pop, [popover]')) return;
    for (let el: HTMLElement | null = target; el; el = el === dialog ? null : el.parentElement) if (el.scrollTop > 0) return;
    sheet = dialog;
    [x0, y0, t0, dy] = [e.touches[0]!.clientX, e.touches[0]!.clientY, e.timeStamp, 0];
  };

  const move = (e: TouchEvent) => {
    if (!sheet) return;
    const [x, y] = [e.touches[0]!.clientX - x0, e.touches[0]!.clientY - y0];
    // the first movement decides: up or sideways belongs to the content
    if (!dy && (y <= 0 || Math.abs(x) > y)) return void (sheet = null);
    dy = Math.max(1, y);
    sheet.style.transition = 'none';
    sheet.style.transform = `translateY(${dy}px)`;
  };

  const end = (e: TouchEvent) => {
    const d = sheet;
    sheet = null;
    if (!d || !dy) return;
    const speed = dy / Math.max(1, e.timeStamp - t0);
    const close = e.type === 'touchend' && (dy > CLOSE_PX || (dy > FLICK_PX && speed > FLICK));
    const reset = () => (d.style.transition = d.style.transform = '');
    if (reducedMotion()) {
      reset();
      if (close) d.close();
      return;
    }
    d.style.transition = 'transform 0.16s ease-out';
    d.style.transform = close ? 'translateY(100%)' : 'translateY(0)';
    // a timer, as transitionend never comes when the page goes to the background
    setTimeout(() => {
      if (close) d.close();
      reset();
    }, 160);
  };

  const events = { touchstart: start, touchmove: move, touchend: end, touchcancel: end };
  for (const [name, fn] of Object.entries(events)) root.addEventListener(name, fn as EventListener, { passive: true });
  return () => {
    for (const [name, fn] of Object.entries(events)) root.removeEventListener(name, fn as EventListener);
  };
}
