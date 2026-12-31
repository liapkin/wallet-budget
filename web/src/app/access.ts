import { HttpErrorResponse, HttpEventType, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { catchError, tap, throwError } from 'rxjs';

export type AccessProblem = 'connection' | 'session';

@Injectable({ providedIn: 'root' })
export class Access {
  readonly problem = signal<AccessProblem | null>(null);

  report(error: HttpErrorResponse) {
    if (error.status === 401 || this.isHtml(error)) this.problem.set('session');
    else if (error.status === 403) return;
    else if (error.status === 0 && this.problem() !== 'session') this.problem.set('connection');
  }

  /** An answer came through, so the connection is back. */
  answered() {
    if (this.problem() === 'connection') this.problem.set(null);
  }

  reload() {
    window.location.reload();
  }

  private isHtml(error: HttpErrorResponse) {
    const contentType = error.headers.get('content-type')?.toLowerCase() ?? '';
    const body = typeof error.error === 'string' ? error.error.trimStart().toLowerCase() : '';
    return contentType.includes('text/html') || body.startsWith('<!doctype html') || body.startsWith('<html');
  }
}

export const accessInterceptor: HttpInterceptorFn = (request, next) => {
  const access = inject(Access);
  return next(request).pipe(tap((event) => { if (event.type === HttpEventType.Response) access.answered(); }), catchError((error: unknown) => {
    if (request.url.startsWith('/api/') && error instanceof HttpErrorResponse) access.report(error);
    // a lost answer does not say whether the change was made
    if (error instanceof HttpErrorResponse && error.status === 0 && request.method !== 'GET')
      return throwError(() => new HttpErrorResponse({ status: 0, url: request.url, error: { error: 'No connection. Check that it was not saved before you try again.' } }));
    return throwError(() => error);
  }));
};
