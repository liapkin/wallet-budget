import { Component, ElementRef, Injectable, effect, inject, signal, viewChild } from '@angular/core';

export type ToastItem = { id: number; msg: string; kind: 'ok' | 'err' };

@Injectable({ providedIn: 'root' })
export class Toast {
  readonly items = signal<ToastItem[]>([]);
  private n = 0;
  show(msg: string, kind: 'ok' | 'err' = 'ok') {
    const id = ++this.n;
    this.items.update((l) => [...l, { id, msg, kind }]);
    setTimeout(() => this.items.update((l) => l.filter((t) => t.id !== id)), 3000);
  }
}

@Component({
  selector: 'app-toasts',
  template: `<div #stack class="toast-stack" popover="manual" role="status" aria-live="polite">
    @for (t of toast.items(); track t.id) {
      <div class="toast" [class.err]="t.kind === 'err'" animate.enter="toast-enter" animate.leave="toast-leave">{{ t.msg }}</div>
    }
  </div>`,
})
export class Toasts {
  protected toast = inject(Toast);
  private stack = viewChild.required<ElementRef<HTMLElement>>('stack');

  constructor() {
    // re-showing puts the stack on top of any open modal dialog (top layer); jsdom has no popover API
    effect(() => {
      const el = this.stack().nativeElement;
      el.hidePopover?.();
      if (this.toast.items().length) el.showPopover?.();
    });
  }
}
