// Records scripts/tour/story.mjs against a running demo, one drawn frame at a time, so the film is smooth on any machine.
//   node scripts/tour/record.mjs <demo url> <out dir> --stills   one picture per beat, to judge the story first
//   node scripts/tour/record.mjs <demo url> <out dir> --only=pizza,buy   only these scenes, to judge the movement or redo one
//   node scripts/tour/record.mjs <demo url> <out dir>            every scene as its own clip, 60 frames a second
//   node scripts/tour/join.mjs <out dir> <film.mp4>              edits the clips together
// Start the demo on the story's day first: NODE_OPTIONS="--import $PWD/scripts/tour/clock.mjs" pnpm demo
// Each run changes the demo data, so seed it again before the next one.
// Needs ffmpeg and Playwright; Playwright is not a dependency of this project, so point PLAYWRIGHT at its index.mjs.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCENES, story } from './story.mjs';

const [url, out] = process.argv.slice(2);
const stills = process.argv.includes('--stills');
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',') ?? Object.keys(SCENES);
const unknown = only.filter((n) => !(n in SCENES));
if (unknown.length) throw new Error(`no such scene: ${unknown}`);
const FPS = 60;
const SCALE = stills ? 1 : 1.5;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: SCALE, serviceWorkers: 'block', colorScheme: 'light' });
const start = new Date(process.env.TOUR_DATE ?? '2026-10-15T10:00:00Z');
await context.clock.install({ time: start });
// an installed clock still runs by itself; unpaused, the app would live through the time each picture takes
await context.clock.pauseAt(start);
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
let waiting = 0;
page.on('request', () => waiting++);
for (const end of ['requestfinished', 'requestfailed']) page.on(end, () => waiting--);
await page.route('**/tour-stage', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync(new URL('stage.html', import.meta.url), 'utf8') }));
await page.goto(`${url}/tour-stage`);
// the captions use the app's own fonts
await page.evaluate(async () => {
  const app = new DOMParser().parseFromString(await (await fetch('/')).text(), 'text/html');
  for (const l of app.querySelectorAll('link[rel=stylesheet]')) { const n = document.createElement('link'); n.rel = 'stylesheet'; n.href = l.getAttribute('href'); document.head.prepend(n); await new Promise((ok) => (n.onload = ok)); }
  await Promise.all(['44px "Pixelify Sans"', '20px "Ubuntu Mono"', 'bold 20px "Ubuntu Mono"'].map((f) => document.fonts.load(f)));
});

const cdp = await context.newCDPSession(page);
const encoder = (name) => spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
  '-c:v', 'libx264', '-crf', '14', '-preset', 'medium', '-pix_fmt', 'yuv420p', join(out, `${name}.mp4`)], { stdio: ['pipe', 'inherit', 'inherit'] });
const finish = async (e) => { e.stdin.end(); const [code] = await once(e, 'close'); if (code) throw new Error(`ffmpeg stopped with ${code}`); };

class Enough extends Error {}
let ffmpeg = null, clock = 0, exact = 0, beats = 0, left = only.length, fps = 10, recording = false;
const marks = [];
const appTime = () => page.evaluate(() => performance.now());
let skipped = 0, begun = 0;
async function frame() {
  exact += 1000 / fps;
  const ms = Math.round(exact) - clock;
  clock += ms;
  await page.clock.runFor(ms);
  for (let i = 0; waiting > 0 && i < 400; i++) await new Promise((r) => setTimeout(r, 5));
  await page.evaluate((n) => tour.step(n), 1000 / fps);
  if (!ffmpeg || !recording) return;
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true, clip: { x: 0, y: 0, width: 1280, height: 800, scale: SCALE } });
  if (!ffmpeg.stdin.write(Buffer.from(data, 'base64'))) await once(ffmpeg.stdin, 'drain');
}
const wait = async (ms) => { for (let n = Math.round((ms * fps) / 1000); n > 0; n--) await frame(); };
const call = (name, ...args) => page.evaluate(([n, a]) => { tour[n](...a); }, [name, args]);

const act = {
  wait,
  set: (values) => call('set', values),
  tween: (to, ms, delay) => call('tween', to, ms, delay),
  say: (...args) => call('say', ...args),
  where: (...args) => page.evaluate((a) => tour.where(...a), args),
  run: (fn, arg) => page.evaluate(fn, arg),
  async open(device, path) {
    await page.evaluate(([d, p]) => { document.querySelector(`iframe[name=${d}]`).src = p; }, [device, path]);
    await wait(2500);
  },
  async scroll(device, y, ms = 900) { await call('scroll', device, y, ms); await wait(ms); },
  /** Moves the pointer to an element and presses it. */
  async press(device, sel, text, { ms = 900, closest, rest = 400 } = {}) {
    const { x, y } = await act.where(device, sel, text, closest);
    await call('tween', { cx: x, cy: y, cursor: 1 }, ms);
    await wait(ms + 80);
    await call('set', { ring: 0 });
    await call('tween', { ring: 1 }, 420);
    await wait(90);
    await page.evaluate((a) => { const e = tour.find(...a); e.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); if (e.matches('input:not([type=checkbox]), textarea')) e.focus({ preventScroll: true }); e.click(); }, [device, sel, text, closest]);
    await wait(rest);
  },
  async type(device, sel, value, perKey = 125) {
    for (let i = 1; i <= value.length; i++) { await call('type', [device, sel], value.slice(0, i)); await wait(perKey); }
    await page.evaluate((a) => tour.find(...a).dispatchEvent(new Event('change', { bubbles: true })), [device, sel]);
  },
  /** Jumps the app's clock, for the seasons at the end. */
  async date(iso) { await page.clock.setSystemTime(new Date(iso)); const before = await appTime(); await page.clock.fastForward(61_000); skipped += (await appTime()) - before; await wait(100); },
  /** Starts a scene in its own clip. The others are played through quickly, because later scenes build on what they changed. */
  async scene(name) {
    if (!(name in SCENES)) throw new Error(`${name} is not in SCENES`);
    if (ffmpeg) { const e = ffmpeg; ffmpeg = null; await finish(e); }
    if (left === 0) throw new Enough();
    const wanted = only.includes(name);
    if (wanted) left--;
    if (wanted && !stills) ffmpeg = encoder(name);
    fps = ffmpeg ? FPS : 10;
  },
  record(on) { recording = on; },
  /** Names this moment; `--stills` keeps a picture of it. */
  async beat(name) {
    marks.push(`${(clock / 1000).toFixed(1)}s ${name}`);
    if (stills) writeFileSync(join(out, `${String(++beats).padStart(2, '0')}-${name}.png`), await page.screenshot());
  },
};

begun = await appTime();
try {
  await story(act).catch((e) => { if (!(e instanceof Enough)) throw e; });
  const drift = (await appTime()) - begun - skipped - clock;
  if (Math.abs(drift) > 50) throw new Error(`the app's clock is ${Math.round(drift)} ms off the film's: its animations play at the wrong speed`);
} finally {
  if (ffmpeg) await finish(ffmpeg);
  await browser.close();
  console.log(marks.join('\n'));
  if (problems.length) console.log('page errors:', problems);
}
