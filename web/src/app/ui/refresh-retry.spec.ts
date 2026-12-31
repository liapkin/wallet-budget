import { TestBed } from '@angular/core/testing';
import { Api } from '../api';
import { Refresh, retryFailed } from './refresh';

describe('retryFailed', () => {
  it('loads again on a refresh only while the first load has failed', () => {
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: {} }] });
    let failed = false;
    let loads = 0;
    TestBed.runInInjectionContext(() => retryFailed(() => failed, () => void loads++));
    const refresh = () => { TestBed.inject(Refresh).tick.update((n) => n + 1); TestBed.tick(); };
    refresh();
    expect(loads).toBe(0);
    failed = true;
    refresh();
    expect(loads).toBe(1);
    failed = false;
    refresh();
    expect(loads).toBe(1);
  });
});
