import { signal } from '@angular/core';
import { HttpErrorResponse, HttpResponse, type HttpInterceptorFn } from '@angular/common/http';
import { map } from 'rxjs';

// The cookie also tells the server which database a navigation or download link means; API calls say it in a header.
export const readDemo = (cookie = document.cookie): boolean => cookie.split(';').some((c) => c.trim() === 'demo=1');

/** Fixed for the life of the page: switching always loads a new one. */
export const demoMode = signal(readDemo());

/** Keeps what a guest leaves on the device apart from the owner's. */
export const storageKey = (key: string): string => (demoMode() ? `demo:${key}` : key);

const load = () => location.replace('/month');
// a long life, so the app never flips back to real data by itself in front of guests
const write = (value: string, maxAge: number) => {
  document.cookie = `demo=${value}; path=/; max-age=${maxAge}; SameSite=Strict${location.protocol === 'https:' ? '; Secure' : ''}`;
};

export function enterDemo(go = load): void {
  write('1', 365 * 86_400);
  go();
}

export function exitDemo(go = load): void {
  write('', 0);
  go();
}

/** Another tab may have switched, or Back may have brought an old page to life: load again in the current mode. */
export function reloadIfSwitched(reload = () => location.reload()): boolean {
  if (readDemo() === demoMode()) return false;
  reload();
  return true;
}

/** States the page's mode on every API call and drops any answer from the other database. Local servers send no mark. */
export const demoInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api/')) return next(request);
  const mode = demoMode() ? '1' : '0';
  return next(request.clone({ setHeaders: { 'X-Demo': mode } })).pipe(map((event) => {
    if (event instanceof HttpResponse) {
      const mark = event.headers.get('x-demo');
      if (mark === null ? mode === '1' : mark !== mode) {
        throw new HttpErrorResponse({ status: 409, url: request.url, error: { error: 'Answer from the wrong mode. Reload the page.' } });
      }
    }
    return event;
  }));
};
