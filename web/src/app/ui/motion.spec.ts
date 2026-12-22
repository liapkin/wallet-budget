import { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { fmt } from '../format';
import { burst } from './burst';
import { hidden } from './privacy';
import { Roll } from './roll';
import { deviceReducedMotion } from './viewport';

const reduce = (on: boolean) => (deviceReducedMotion as WritableSignal<boolean>).set(on);

const mount = (cents: number) => {
  const f = TestBed.createComponent(Roll);
  f.componentRef.setInput('cents', cents);
  f.detectChanges();
  return f;
};
const text = (f: ReturnType<typeof mount>) => (f.nativeElement as HTMLElement).textContent!.trim();

describe('app-roll', () => {
  afterEach(() => {
    hidden.set(false);
    reduce(false);
  });

  it('has the final value in its text from the start', () => {
    const f = mount(123456);
    expect(text(f)).toBe(fmt(123456));
    f.componentRef.setInput('cents', 500);
    f.detectChanges();
    expect(text(f)).toBe(fmt(500));
  });

  it('masks at once in privacy mode', () => {
    const f = mount(123456);
    hidden.set(true);
    f.detectChanges();
    expect(text(f)).toContain('••••');
    expect(f.nativeElement.querySelector('.run')).toBeNull();
  });

  it('does not count with reduced motion', () => {
    reduce(true);
    const f = mount(123456);
    expect(text(f)).toBe(fmt(123456));
    expect(f.nativeElement.querySelector('.run')).toBeNull();
  });
});

describe('burst', () => {
  it('does nothing where elements cannot animate (jsdom)', () => {
    const before = document.body.childElementCount;
    burst(document.body);
    expect(document.body.childElementCount).toBe(before);
  });
});
