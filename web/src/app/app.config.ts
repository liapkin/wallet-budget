import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { NavigationError, PreloadAllModules, provideRouter, withInMemoryScrolling, withNavigationErrorHandler, withPreloading, withViewTransitions, type ViewTransitionInfo } from '@angular/router';
import { routes } from './app.routes';
import { accessInterceptor } from './access';
import { demoInterceptor } from './ui/demo';

const CHUNK_RELOAD_KEY = 'chunk-reload';
const CHUNK_RELOAD_WINDOW_MS = 10_000;

// After a deploy, a stale tab requests a removed lazy chunk and gets index.html back; reload once to fetch the new build.
export function reloadOnStaleChunk(e: NavigationError, store: Storage = sessionStorage, now = Date.now(), assign = (url: string) => location.assign(url)): boolean {
  if (!isChunkLoadError(e.error)) return false;
  const last: { url: string; at: number } | null = JSON.parse(store.getItem(CHUNK_RELOAD_KEY) ?? 'null');
  if (last?.url === e.url && now - last.at < CHUNK_RELOAD_WINDOW_MS) return false;
  store.setItem(CHUNK_RELOAD_KEY, JSON.stringify({ url: e.url, at: now }));
  assign(e.url);
  return true;
}

function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'ChunkLoadError' || /dynamically imported module|Importing a module script failed/.test(error.message));
}

// The add form slides up over the new page; a page fade on top of that flashes and draws the bars over the form.
export function skipFadeUnderForm({ transition, from, to }: Pick<ViewTransitionInfo, 'transition' | 'from' | 'to'>): void {
  if (from.queryParamMap.has('add') || to.queryParamMap.has('add')) transition.skipTransition();
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withFetch(), withInterceptors([accessInterceptor, demoInterceptor])),
    provideRouter(
      routes,
      withPreloading(PreloadAllModules),
      withNavigationErrorHandler((e) => void reloadOnStaleChunk(e)),
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled' }),
      withViewTransitions({ skipInitialTransition: true, onViewTransitionCreated: skipFadeUnderForm }),
    ),
  ],
};
