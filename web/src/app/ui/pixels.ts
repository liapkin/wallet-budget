import { Component, computed, input } from '@angular/core';

/** Palette character to CSS variable; '.' is transparent. */
export const PALETTE: Readonly<Record<string, string>> = {
  t: '--text', s: '--surface', a: '--accent', g: '--good', r: '--bad', w: '--warn', m: '--muted', b: '--border',
  1: '--c1', 2: '--c2', 3: '--c3', 4: '--c4', 5: '--c5', 6: '--c6', 7: '--c7', 8: '--c8',
};

export type Layer = readonly [token: string, path: string];

const cache = new Map<string, { width: number; height: number; layers: Layer[] }>();

function parse(grid: string) {
  let parsed = cache.get(grid);
  if (parsed) return parsed;
  const rows = grid.trim().split('\n');
  const paths = new Map<string, string>();
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/([^.])\1*/g)) {
      const token = PALETTE[run[1]];
      paths.set(token, `${paths.get(token) ?? ''}M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`);
    }
  });
  parsed = { width: rows[0].length, height: rows.length, layers: [...paths] };
  cache.set(grid, parsed);
  return parsed;
}

/** One path per colour, horizontal runs merged. Memoised per sprite. */
export const toLayers = (grid: string): Layer[] => parse(grid).layers;

/** `<app-px [sprite]="COIN" [scale]="2" />`: a decorative pixel sprite. */
@Component({
  selector: 'app-px',
  template: `<svg [attr.viewBox]="'0 0 ' + art().width + ' ' + art().height" [attr.width]="art().width * scale()" [attr.height]="art().height * scale()" shape-rendering="crispEdges" aria-hidden="true">@for (l of art().layers; track l[0]) {<path [style.fill]="'var(' + l[0] + ')'" [attr.d]="l[1]" />}</svg>`,
  styles: `
    :host { display: block; }
    svg { display: block; max-width: 100%; height: auto; }`,
})
export class Px {
  sprite = input.required<string>();
  scale = input(2);
  protected art = computed(() => parse(this.sprite()));
}
