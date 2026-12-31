import { ActivatedRouteSnapshot, convertToParamMap } from '@angular/router';
import { vi } from 'vitest';
import { reloadOnStaleChunk, skipFadeUnderForm } from './app.config';

describe('reloadOnStaleChunk', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage;
  };
  const stale = { url: '/inbox', error: new TypeError('Failed to fetch dynamically imported module: /inbox-X.js') };

  it('reloads once to the target for a stale chunk, then stops for a persistent failure', () => {
    const s = store();
    const assign = vi.fn();
    expect(reloadOnStaleChunk(stale as never, s, 1000, assign)).toBe(true);
    expect(reloadOnStaleChunk(stale as never, s, 2000, assign)).toBe(false);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith('/inbox');
  });

  it('retries after the guard window has passed', () => {
    const s = store();
    const assign = vi.fn();
    reloadOnStaleChunk(stale as never, s, 1000, assign);
    expect(reloadOnStaleChunk(stale as never, s, 1000 + 11_000, assign)).toBe(true);
  });

  it('leaves other navigation errors to the default handling', () => {
    const assign = vi.fn();
    expect(reloadOnStaleChunk({ url: '/month', error: new Error('boom') } as never, store(), 0, assign)).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('skipFadeUnderForm', () => {
  const page = (query: Record<string, string>) => ({ queryParamMap: convertToParamMap(query) }) as ActivatedRouteSnapshot;
  const skips = (from: Record<string, string>, to: Record<string, string>) => {
    const skipTransition = vi.fn();
    skipFadeUnderForm({ transition: { skipTransition } as never, from: page(from), to: page(to) });
    return skipTransition.mock.calls.length > 0;
  };

  it('skips the page fade only when the add form opens', () => {
    expect(skips({}, { add: '1' })).toBe(true);
    expect(skips({ add: '1' }, {})).toBe(true);
    expect(skips({}, { month: '2026-10' })).toBe(false);
  });
});
