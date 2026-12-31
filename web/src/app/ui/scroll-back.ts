const GIVE_UP_MS = 1500;

/** Scrolls to `y` as soon as the page is tall enough for it; a touch, a wheel or a key by the user, or a call of the answer, ends the wait. */
export function scrollBackTo(y: number): () => void {
  const until = performance.now() + GIVE_UP_MS;
  const users = ['touchstart', 'wheel', 'keydown'];
  let going = true;
  const stop = () => {
    going = false;
    for (const name of users) window.removeEventListener(name, stop);
  };
  for (const name of users) window.addEventListener(name, stop, { passive: true });
  const step = () => {
    if (!going) return;
    const tall = document.documentElement.scrollHeight - window.innerHeight >= y;
    if (tall || performance.now() > until) {
      window.scrollTo(0, y);
      return stop();
    }
    requestAnimationFrame(step);
  };
  step();
  return stop;
}
