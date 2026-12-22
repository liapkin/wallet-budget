import { TestBed } from '@angular/core/testing';
import type { Mood } from '../../../../shared/src/mood.ts';
import { hidden } from './privacy';
import { World } from './world';

const state: Mood = { sky: 'night', weather: 'storm', season: 'winter', pip: 'sad', purse: 0 };

function render() {
  const f = TestBed.createComponent(World);
  f.componentRef.setInput('state', state);
  f.componentRef.setInput('message', 'Fun money is over by $160.46.');
  f.componentRef.setInput('sub', '9 days left.');
  f.detectChanges();
  return f.nativeElement as HTMLElement;
}

describe('world', () => {
  afterEach(() => hidden.set(false));

  it('shows the message and the weather', () => {
    const el = render();
    expect(el.textContent).toContain('over by $160.46');
    expect(el.textContent).toContain('9 days left.');
    expect(el.classList).toContain('storm');
    expect(el.querySelector('.drop')).not.toBeNull();
    expect(el.querySelector('button[aria-label="Pip"]')!.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('goes neutral when amounts are hidden', () => {
    hidden.set(true);
    const el = render();
    expect(el.textContent).not.toContain('160');
    expect(el.textContent).not.toContain('days left');
    expect(el.textContent).toContain('Amounts are hidden.');
    expect(el.classList).toContain('sun');
    expect(el.classList).toContain('night');
    expect(el.querySelector('.drop')).toBeNull();
    expect(el.querySelector('app-pip-live')!.classList).toContain('mood-calm');
  });

  it('draws the village, glowing after dark, and none of it when amounts are hidden', () => {
    const f = TestBed.createComponent(World);
    f.componentRef.setInput('state', state);
    f.componentRef.setInput('message', 'ok');
    f.componentRef.setInput('village', ['lamp', 'house', 'chimney', 'windmill', 'flag']);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const drawn = () => [...el.querySelectorAll('[data-item]')].map((x) => x.getAttribute('data-item')).sort();
    expect(drawn()).toEqual(['chimney', 'flag', 'house', 'lamp', 'windmill']);
    expect(el.querySelectorAll('.glow').length).toBe(3);
    expect(el.querySelectorAll('.puff').length).toBe(2);
    expect(el.querySelector('.sr')!.textContent).toBe("Pip's village: 5 of 12 built");
    hidden.set(true);
    f.detectChanges();
    expect(drawn()).toEqual([]);
    expect(el.querySelector('.glow, .puff, .sr')).toBeNull();
  });
});
