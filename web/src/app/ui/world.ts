import { afterRenderEffect, Component, computed, ElementRef, inject, input, viewChild } from '@angular/core';
import type { Mood } from '../../../../shared/src/mood.ts';
import { VILLAGE_ITEMS } from '../../../../shared/src/village.ts';
import { burst } from './burst';
import { PipLive } from './pip';
import { Px } from './pixels';
import { hidden } from './privacy';
import * as S from './sprites';
import * as V from './village-sprites';

const SKY = {
  dawn: '#7d86c4 #a794c4 #dd9fb0 #f5b99a #fcd9a0',
  day: '#74bdec #8acaf0 #a3d6f3 #bfe4f6 #dcf1f7',
  dusk: '#47477f #745796 #b06290 #e57d74 #f6ae6c',
  night: '#0e1330 #141b3e #1c254e #26315f #32406e',
  grey: '#8fa3b1 #9eb0bb #aebdc6 #bfcbd2 #d0d9de',
  storm: '#3f495b #4b5668 #586375 #677284 #788394',
  greyNight: '#171b26 #1d2230 #252b3a #2e3544 #384050',
};
/** far hill, near hill, grass tip, grass, soil, soil speckle */
const LAND = {
  spring: '#a9d69a #86c274 #a5dc6c #6cb04a #8a5a34 #6f4527',
  summer: '#98c978 #74b15c #8cc94f #5a9c38 #8a5a34 #6f4527',
  autumn: '#cdb272 #b2974f #d6b455 #a98b35 #83512f #683d23',
  winter: '#e3edf5 #c9dae9 #ffffff #dbe7f2 #84695a #6c5448',
};
/** Sprite palette: the same in both app themes. */
const INK = '--text:#2a2320;--surface:#fffaf0;--border:#cfd8e0;--accent:#2d6a52;--muted:#8a8578;--good:#3f9e57;--bad:#c94a3a;--warn:#9a6231;'
  + '--c1:#3b8fd0;--c2:#dd7632;--c3:#2f8f5b;--c5:#f0b32c;--c6:#e2607f;--c8:#6f9c33';
const DIM = { dawn: 'brightness(.94) sepia(.12)', day: 'none', dusk: 'brightness(.84) sepia(.18)', night: 'brightness(.6) saturate(.75)' };

/** A smooth pixel hill in one palette colour. */
const hill = (w: number, h: number, c: string) =>
  Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => ((h * (1 - Math.cos((2 * Math.PI * (x + 0.5)) / w))) / 2 >= h - y - 0.5 ? c : '.')).join(''),
  ).join('\n');
const HILL_FAR = hill(120, 24, '7');
const HILL_NEAR = hill(90, 14, '4');

/** Repeatable scatter, so nothing moves between renders. */
const spread = (n: number, step: number, seed = 0) => Array.from({ length: n }, (_, i) => (((i + 1) * step + seed) % 97) / 97);

const FAR_TREES = [176, 430, 590, 780, 960, 1180, 1340, 1500];
const NEAR_TREES = [4, 500, 700, 862, 1090, 1262, 1420, 1570];
const TUFTS = [70, 250, 345, 470, 610, 760, 905, 1030, 1190, 1350, 1480];
const STARS = spread(34, 41).map((x, i) => ({ x: x * 100, y: (i * 29) % 88, d: (i % 7) * 0.6, big: i % 9 === 4 }));
const DROPS = spread(130, 61).map((x, i) => ({ x: x * 100, d: -((i * i * 7 + i * 3) % 101) / 112 }));
const FLAKES = spread(34, 53, 11).map((x, i) => ({ x: x * 100, d: -((i * 31) % 90) / 10, t: 8 + (i % 4) }));
const COINS: [x: number, y: number, stack: boolean][][] = [
  [],
  [[0, 0, false]],
  [[0, 0, true], [12, 9, false]],
  [[0, 0, true], [0, 9, true], [39, 0, true], [48, 9, false]],
  [[0, 0, true], [0, 9, true], [0, 18, true], [39, 0, true], [39, 9, true], [18, 27, false], [78, 0, false]],
];
/** left (% of width), top px, small */
const CLOUDS: [number, number, boolean][] = [
  [14, 20, false], [58, 8, false], [86, 44, true], [34, 6, true], [3, 46, true], [72, 30, false], [44, 34, false], [93, 4, false], [24, 48, true],
];

/** Village items that are one sprite standing on the ground; the windmill, flag and chimney have their own markup. */
const PLAIN: Record<string, string> = { well: V.WELL, house: V.HOUSE, lamp: V.LAMP, fence: V.FENCE, path: V.PATH, garden: V.GARDEN, bench: V.BENCH, mailbox: V.MAILBOX, bridge: V.BRIDGE };

/** `<app-world [state]="mood" message="..." sub="..." />`: Pip's scene. With privacy on it shows nothing about money. */
@Component({
  selector: 'app-world',
  imports: [Px, PipLive],
  host: { '[class]': "view().weather + ' ' + view().sky + (built().length ? ' village' : '')" },
  template: `
    <div class="scene" [style]="vars()">
      <div class="bg" aria-hidden="true">
        @if (view().sky === 'night' && clear()) {
          @for (s of stars; track $index) { <i class="star" [class.big]="s.big" [style.left.%]="s.x" [style.top.px]="s.y" [style.animation-delay.s]="s.d"></i> }
        }
        @if (clear()) { <app-px class="orb" [sprite]="view().sky === 'night' ? moon : sun" [scale]="3" /> }
        <div class="clouds">
          @for (c of clouds(); track $index) {
            <app-px [sprite]="c[2] ? cloudSmall : cloud" [scale]="3" [style.left.%]="c[0]" [style.top.px]="c[1]" [style.animation-delay.s]="$index * -7" />
          }
        </div>
        <div class="land">
          @for (i of [0, 1, 2, 3, 4, 5]; track i) {
            <app-px class="far" [sprite]="hillFar" [scale]="3" [style.left.px]="i * 310 - 90" />
            <app-px class="near" [sprite]="hillNear" [scale]="3" [style.left.px]="i * 330 + 80" />
          }
          @for (x of farTrees(); track x) { <app-px class="tree back" [sprite]="tree()" [scale]="3" [style.left.px]="x" /> }
          @if (has('windmill')) {
            <div class="v windmill" data-item="windmill">
              <app-px [sprite]="v.WINDMILL" [scale]="3" />
              <app-px class="blades one" [sprite]="v.BLADES" [scale]="3" />
              <app-px class="blades two" [sprite]="v.BLADES_TURNED" [scale]="3" />
            </div>
          }
          <app-px class="stall" [sprite]="stall" [scale]="3" />
          <div class="ground"></div>
          @for (x of nearTrees(); track x) { <app-px class="tree" [sprite]="tree()" [scale]="3" [style.left.px]="x" /> }
          @for (x of tufts(); track x) {
            @if (deco(); as d) { <app-px class="tuft" [sprite]="d" [scale]="3" [style.left.px]="x" [style.bottom.px]="9 + ($index % 3) * 7" /> }
          }
          @for (i of plain(); track i.id) { <app-px class="v" [class]="i.id" [attr.data-item]="i.id" [sprite]="i.sprite" [scale]="3" /> }
          @if (has('chimney')) { <app-px class="v chimney" data-item="chimney" [sprite]="v.CHIMNEY" [scale]="3" /> }
          @if (has('flag')) {
            <app-px class="v flag one" data-item="flag" [sprite]="v.FLAG" [scale]="3" />
            <app-px class="v flag two" [sprite]="v.FLAG_WAVE" [scale]="3" />
          }
        </div>
        @if (has('chimney')) { <i class="puff"></i><i class="puff late"></i> }
        @if (view().sky === 'dusk' || view().sky === 'night') {
          @if (has('lamp')) { <i class="glow lamplight"></i> }
          @if (has('house')) { <i class="glow windowlight"></i><i class="glow windowlight second"></i> }
        }
        <div class="coins" [class.low]="has('house')">
          @for (c of coins[view().purse]; track $index) { <app-px [sprite]="c[2] ? stack : coin" [scale]="3" [style.left.px]="c[0]" [style.bottom.px]="c[1]" /> }
        </div>
        @if (falling(); as kind) {
          @for (f of flakes; track $index) {
            <i class="fall" [class]="kind" [style.left.%]="f.x" [style.animation-duration.s]="f.t" [style.animation-delay.s]="f.d"></i>
          }
        }
        @for (d of drops(); track $index) { <i class="drop" [style.left.%]="d.x" [style.animation-delay.s]="d.d"></i> }
        @if (view().weather === 'storm') { <i class="flash"></i> }
      </div>
      @if (built().length) { <span class="sr">Pip's village: {{ built().length }} of {{ total }} built</span> }
      <button type="button" class="pip" aria-label="Pip" (click)="live().hop()"><app-pip-live [mood]="view().pip" [scale]="4" /></button>
    </div>
    <div class="say">
      <p>{{ text().message }}</p>
      @if (text().sub) { <small>{{ text().sub }}</small> }
    </div>`,
  styles: `
    :host { display: block; position: relative; container-type: inline-size; margin-bottom: var(--sp-4); --pip: clamp(66px, 17cqw, 250px); }
    /* room left of Pip for the flag, lamp and house; narrow scenes set their own below */
    :host(.village) { --pip: clamp(170px, 17cqw, 250px); }
    .scene, .bg, .flash { position: absolute; inset: 0; }
    .scene { position: relative; height: 190px; overflow: hidden; border: 3px solid #2a2320; border-radius: var(--r); background: var(--sky); isolation: isolate; }
    .bg app-px, .bg i { position: absolute; }
    .star { width: 3px; height: 3px; background: #fff6d8; animation: twinkle 4.2s steps(1) infinite; }
    .star.big { width: 9px; height: 3px; }
    .star.big::after { content: ''; position: absolute; left: 3px; top: -3px; width: 3px; height: 9px; background: inherit; }
    .orb { left: clamp(14px, 6cqw, 90px); top: 12px; }
    .clouds { --surface: var(--cloud); --border: var(--cloud-shade); --text: var(--cloud-line); }
    .clouds app-px { animation: drift 46s steps(60) infinite alternate; }
    .land { position: absolute; inset: 0; }
    .land, .coins { filter: var(--dim); }
    .land app-px { bottom: 36px; }
    .far { --c7: var(--hill-far); }
    .near { --c4: var(--hill-near); }
    .tree.back { bottom: 45px; opacity: .92; }
    .stall { right: clamp(6px, 3cqw, 48px); }
    /* the village: houses and posts stand on the ground line, the small things of a phone in front of it */
    .scene { --flag: max(4px, var(--pip) - 172px); --lamp: max(44px, var(--pip) - 124px); --house: max(68px, var(--pip) - 98px); }
    .land .house { left: var(--house); }
    .land .chimney { left: calc(var(--house) + 63px); bottom: 84px; }
    .land .lamp { left: var(--lamp); }
    .land .flag { left: var(--flag); }
    .land .path { left: calc(var(--house) + 27px); bottom: 6px; }
    /* small things stand in front of the ground line, where the speech bubble never reaches */
    .land .well { left: calc(var(--pip) + 214px); bottom: 6px; }
    .land .fence { left: calc(var(--pip) + 264px); bottom: 3px; }
    .land .garden { left: calc(var(--pip) + 318px); bottom: 3px; }
    .land .bench { left: calc(var(--pip) + 378px); bottom: 3px; }
    .land .mailbox { left: calc(var(--pip) + 430px); bottom: 3px; }
    .land .bridge { right: 2px; bottom: 0; }
    .land .windmill { position: absolute; right: calc(clamp(6px, 3cqw, 48px) + 76px); bottom: 36px; width: 48px; height: 84px; }
    .land .windmill app-px { left: 0; bottom: 0; }
    .land .windmill .blades { left: -7px; bottom: 30px; }
    .blades.one, .flag.one { animation: frame-one 1.2s steps(1) infinite; }
    .blades.two, .flag.two { opacity: 0; animation: frame-two 1.2s steps(1) infinite; }
    .bg .glow { background: #ffd966; }
    .lamplight { left: calc(var(--lamp) + 6px); bottom: 78px; width: 9px; height: 12px; box-shadow: 0 0 0 6px rgb(255 217 102 / .3), 0 0 0 15px rgb(255 217 102 / .14); }
    .windowlight { left: calc(var(--house) + 18px); bottom: 51px; width: 12px; height: 12px; opacity: .85; box-shadow: 0 0 9px 3px rgb(255 217 102 / .35); }
    .windowlight.second { left: calc(var(--house) + 60px); }
    .puff { left: calc(var(--house) + 69px); bottom: 114px; width: 6px; height: 6px; background: #f4f4f4; opacity: .8; animation: smoke 4s steps(10) infinite; }
    .puff.late { animation-delay: -2s; bottom: 123px; width: 9px; }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

    .ground { position: absolute; left: 0; right: 0; bottom: 0; height: 39px; background:
      repeating-linear-gradient(90deg, var(--grass) 0 6px, transparent 6px 15px, var(--grass) 15px 18px, transparent 18px 33px) 0 0 / 100% 6px no-repeat,
      repeating-linear-gradient(90deg, transparent 0 21px, var(--speck) 21px 27px, transparent 27px 57px) 0 24px / 100% 3px no-repeat,
      repeating-linear-gradient(90deg, transparent 0 48px, var(--speck) 48px 54px, transparent 54px 87px) 0 33px / 100% 3px no-repeat,
      linear-gradient(transparent 3px, var(--tip) 3px 9px, var(--grass) 9px 18px, var(--speck) 18px 21px, var(--soil) 21px); }
    .land .tuft { bottom: 9px; }
    .coins { position: absolute; left: calc(var(--pip) + 108px); bottom: 27px; width: 99px; height: 45px; }
    .pip { position: absolute; left: var(--pip); bottom: 27px; padding: 0; border: 0; background: none; box-shadow: none; border-radius: var(--r); }
    .pip:focus-visible { outline: 3px solid #fffaf0; }
    .fall { top: -8px; width: 6px; height: 6px; animation: fall 9s steps(70) infinite; }
    .snow { background: #fff; width: 3px; height: 3px; }
    .snow:nth-of-type(3n) { width: 6px; height: 6px; }
    .petal { background: #f7a9c0; height: 3px; }
    .leaf { background: #e07a2f; }
    .leaf:nth-of-type(2n) { background: #c4472f; }
    .petal:nth-of-type(n + 16), .leaf:nth-of-type(n + 16) { display: none; }
    .drop { top: -12px; width: 3px; height: 9px; background: #e8f4ff; opacity: .75; animation: rain .9s steps(16) infinite; }
    :host(.storm) .drop { height: 12px; animation-duration: .7s; }
    .flash { background: #dfe8ff; opacity: 0; animation: flash 11s linear infinite; }

    .say { position: absolute; z-index: 1; left: calc(var(--pip) + 218px); top: 22px; max-width: min(430px, max(270px, 100% - var(--pip) - 320px));
      background: var(--surface); color: var(--text); border: 3px solid #2a2320; box-shadow: 0 0 0 3px var(--surface), 0 0 0 6px #2a2320; border-radius: 3px; padding: var(--sp-3) var(--sp-4); margin-right: 6px; }
    .say::before { content: ''; position: absolute; left: -18px; top: 26px; width: 12px; height: 18px; background: #2a2320; clip-path: polygon(100% 0, 100% 100%, 66% 100%, 66% 83%, 33% 83%, 33% 66%, 0 66%, 0 33%, 33% 33%, 33% 17%, 66% 17%, 66% 0); }
    p { margin: 0; font-weight: 700; font-size: var(--fs-lg); line-height: 1.35; text-wrap: balance; }
    small { display: block; margin-top: var(--sp-1); color: var(--muted); font-size: var(--fs-sm); text-wrap: pretty; }
    :host(.village) .say { max-width: min(430px, max(270px, 100% - var(--pip) - 400px)); }
    /* a narrow bubble runs tall: more sky keeps it off the small things, and the windmill moves past it */
    @container (641px <= width <= 900px) {
      :host(.village) .scene { height: 220px; }
      .land .windmill { right: 2px; bottom: 72px; }
    }
    @container (max-width: 640px) {
      :host(.village) .say { max-width: none; }
      .say.say { margin: 10px 6px 0; }
      .scene, .say { --pip: clamp(66px, 17cqw, 250px); }
      .coins.low { bottom: 12px; }
      .scene { height: 170px; --flag: 4px; --lamp: calc(var(--pip) - 20px); --house: calc(var(--pip) + 102px); }
      .land .well { left: 2px; }
      .land .garden { left: 2px; bottom: 0; }
      .land .mailbox { left: calc(var(--pip) - 6px); bottom: 0; }
      .land .bench { left: calc(var(--pip) + 22px); bottom: 0; }
      .land .fence { left: calc(var(--pip) + 66px); bottom: 0; }
      .land .path { bottom: 0; }
      /* on the far hill, so its sails clear the stall */
      .land .windmill { right: 10px; bottom: 72px; }
      .say { position: relative; left: 0; top: 0; max-width: none; margin: 12px 6px 6px; }
      .say::before { left: calc(var(--pip) + 40px); top: -18px; width: 18px; height: 12px; clip-path: polygon(0 100%, 100% 100%, 100% 66%, 83% 66%, 83% 33%, 66% 33%, 66% 0, 33% 0, 33% 33%, 17% 33%, 17% 66%, 0 66%); }
    }

    @keyframes frame-one { 50% { opacity: 0; } }
    @keyframes frame-two { 50% { opacity: 1; } }
    @keyframes smoke { to { transform: translate(12px, -30px); opacity: 0; } }
    @keyframes twinkle { 50% { opacity: .35; } }
    @keyframes drift { to { transform: translateX(66px); } }
    @keyframes fall { to { transform: translate(36px, 190px); } }
    @keyframes rain { to { transform: translate(-24px, 200px); } }
    @keyframes flash { 0%, 6%, 100% { opacity: 0; } 2% { opacity: .2; } }
    /* styles.css stops the animations; this places the still frame */
    @media (prefers-reduced-motion: reduce) {
      :host-context(html:not(.motion)) .fall, :host-context(html:not(.motion)) .flash { display: none; }
      :host-context(html:not(.motion)) .drop { top: 40%; }
      :host-context(html:not(.motion)) .drop:nth-of-type(3n) { top: 16%; }
      :host-context(html:not(.motion)) .drop:nth-of-type(3n + 1) { top: 62%; }
    }
  `,
})
export class World {
  state = input.required<Mood>();
  message = input.required<string>();
  sub = input('');
  /** Village items earned so far; `fresh` is the one to celebrate. */
  village = input<readonly string[]>([]);
  fresh = input<string | null>(null);
  protected live = viewChild.required(PipLive);

  protected view = computed<Mood>(() => (hidden() ? { ...this.state(), weather: 'sun', purse: 2, pip: 'calm' } : this.state()));
  protected text = computed(() =>
    hidden() ? { message: 'Amounts are hidden.', sub: 'Pip is keeping the numbers safe.' } : { message: this.message(), sub: this.sub() },
  );
  protected built = computed(() => (hidden() ? [] : this.village()));
  protected has = (item: string) => this.built().includes(item);
  protected plain = computed(() => Object.keys(PLAIN).filter((id) => this.has(id)).map((id) => ({ id, sprite: PLAIN[id]! })));
  // the two trees at the left edge make room for the village
  protected farTrees = computed(() => (this.built().length ? FAR_TREES.filter((x) => x > 200) : FAR_TREES));
  protected nearTrees = computed(() => (this.built().length ? NEAR_TREES.filter((x) => x > 200) : NEAR_TREES));
  protected tufts = computed(() => (this.built().length ? TUFTS.filter((x) => x > 500) : TUFTS));
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private celebrated: string | null = null;

  constructor() {
    afterRenderEffect(() => {
      const item = this.fresh();
      if (!item || item === this.celebrated || !this.has(item)) return;
      this.celebrated = item;
      const el = this.host.nativeElement.querySelector(`[data-item="${item}"]`);
      if (el) burst(el);
    });
  }

  protected v = V;
  protected total = VILLAGE_ITEMS.length;
  protected clear = computed(() => this.view().weather === 'sun' || this.view().weather === 'cloud');
  protected clouds = computed(() => {
    const w = this.view().weather;
    return CLOUDS.slice(0, w === 'sun' ? 0 : w === 'cloud' ? 3 : CLOUDS.length);
  });
  protected drops = computed(() => {
    const w = this.view().weather;
    return w === 'storm' ? DROPS : w === 'rain' ? DROPS.slice(0, 65) : [];
  });
  protected falling = computed(() => {
    const { season, weather } = this.view();
    if (weather === 'rain' || weather === 'storm') return '';
    return ({ winter: 'snow', spring: 'petal', autumn: 'leaf', summer: '' })[season];
  });
  protected tree = computed(() => S.TREES[this.view().season]);
  protected deco = computed(() => ({ spring: S.FLOWER_TUFT, summer: S.FLOWER_TUFT, autumn: '', winter: S.SNOW_MOUND })[this.view().season]);
  protected vars = computed(() => {
    const { sky, season, weather } = this.view();
    const night = sky === 'night';
    const gloom = weather === 'storm' ? (night ? 'greyNight' : 'storm') : weather === 'overcast' || weather === 'rain' ? (night ? 'greyNight' : 'grey') : null;
    const bands = SKY[gloom ?? sky].split(' ');
    const stops = [0, 26, 45, 62, 77, 100];
    const gradient = bands.map((c, i) => `${c} ${stops[i]}% ${stops[i + 1]}%`).join(',');
    const [far, near, tip, grass, soil, speck] = LAND[season].split(' ');
    const [cloud, shade, line] = night ? (gloom ? ['#49516a', '#363d54', '#222839'] : ['#56628c', '#424d75', '#2c3558'])
      : weather === 'storm' ? ['#8d97a8', '#6f798b', '#2f3747'] : gloom ? ['#e3e8ed', '#bcc6d0', '#647585'] : ['#ffffff', '#dbeaf4', '#6d9dbf'];
    const dim = night ? (season === 'winter' ? 'brightness(.76) saturate(.8)' : DIM.night) : gloom ? `brightness(${weather === 'storm' ? 0.72 : 0.88}) saturate(.8)` : DIM[sky];
    return `${INK};--sky:linear-gradient(${gradient});--hill-far:${far};--hill-near:${near};--tip:${tip};--grass:${grass};--soil:${soil};--speck:${speck};`
      + `--cloud:${cloud};--cloud-shade:${shade};--cloud-line:${line};--dim:${dim}`;
  });

  protected sun = S.SUN;
  protected moon = S.MOON;
  protected cloud = S.CLOUD;
  protected cloudSmall = S.CLOUD_SMALL;
  protected stall = S.STALL;
  protected coin = S.COIN;
  protected stack = S.COIN_STACK;
  protected hillFar = HILL_FAR;
  protected hillNear = HILL_NEAR;
  protected stars = STARS;
  protected flakes = FLAKES;
  protected coins = COINS;
}
