import { TestBed } from '@angular/core/testing';
import { Pip, PipLive, type PipMood, type PipScene } from './pip';
import { PALETTE, toLayers } from './pixels';
import * as sprites from './sprites';

describe('toLayers', () => {
  it('merges horizontal runs into one path per colour', () => {
    expect(toLayers('tt.t\n.55.')).toEqual([
      ['--text', 'M0 0h2v1h-2zM3 0h1v1h-1z'],
      ['--c5', 'M1 1h2v1h-2z'],
    ]);
  });
});

describe('sprites', () => {
  const grids = Object.entries(sprites).filter((e): e is [string, string & (typeof e)[1]] => typeof e[1] === 'string');

  it.each(grids)('%s is rectangular and uses only palette characters', (_, grid) => {
    const rows = grid.trim().split('\n');
    expect(new Set(rows.map(r => r.length)).size).toBe(1);
    expect([...rows.join('')].filter(c => c !== '.' && !PALETTE[c])).toEqual([]);
  });
});

describe('Pip', () => {
  it.each<PipScene>(['all-clear', 'no-records', 'no-spending', 'no-history', 'loading'])('renders %s', scene => {
    const f = TestBed.createComponent(Pip);
    f.componentRef.setInput('scene', scene);
    f.detectChanges();
    const svg = f.nativeElement.querySelector('svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 64 40');
    expect(svg.getAttribute('width')).toBe('128');
    expect(svg.querySelectorAll('path').length).toBeGreaterThan(2);
  });

  it.each<PipMood>(['happy', 'calm', 'worried', 'sad', 'asleep'])('renders live mood %s and hops', mood => {
    const f = TestBed.createComponent(PipLive);
    f.componentRef.setInput('mood', mood);
    f.detectChanges();
    expect(f.nativeElement.querySelectorAll('svg').length).toBeGreaterThan(3);
    expect(() => f.componentInstance.hop()).not.toThrow();
  });
});
