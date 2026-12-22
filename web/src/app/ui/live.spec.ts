import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Api } from '../api';
import { live, Refresh } from './refresh';

describe('live', () => {
  const settle = async () => { for (let i = 0; i < 4; i++) { TestBed.tick(); await Promise.resolve(); await new Promise((r) => setTimeout(r)); } };

  it('keeps the old value while it loads again, and starts empty for new params', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: {} }] });
    const answers: ((v: string) => void)[] = [];
    const month = signal('a');
    const asked: string[] = [];
    const data = TestBed.runInInjectionContext(() =>
      live({ params: () => month(), loader: ({ params }) => { asked.push(params); return new Promise<string>((resolve) => answers.push(resolve)); } }));
    const { tick } = TestBed.inject(Refresh);
    await settle();
    // a change during the first load asks once more after it
    tick.update((n) => n + 1);
    await settle();
    expect(asked).toEqual(['a']);
    answers[0]!('one');
    await settle();
    expect([data.value(), asked]).toEqual(['one', ['a', 'a']]);
    answers[1]!('two');
    await settle();
    expect(data.value()).toBe('two');
    month.set('b');
    await settle();
    expect([data.hasValue(), asked.at(-1)]).toEqual([false, 'b']);
  });
});
