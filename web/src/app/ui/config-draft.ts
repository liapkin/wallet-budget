import { computed, DestroyRef, inject, signal, type WritableSignal } from '@angular/core';
import type { Config } from '../../../../shared/src/types.ts';
import { Api } from '../api';
import { retryFailed } from './refresh';
import { Toast } from './toast';

/** Clone, mutate, replace: a new reference so signals notify. */
export function editDraft<T>(draft: WritableSignal<T | null>, fn: (c: T) => void) {
  draft.update((d) => {
    const c = structuredClone(d!);
    fn(c);
    return c;
  });
}

let pending: (() => boolean) | null = null;
/** True while the page on screen holds unsaved edits; the route guard asks before leaving. */
export const unsaved = (): boolean => pending?.() ?? false;
/** Registers a page's dirty check for the route guard. Call in an injection context. */
export function trackUnsaved(dirty: () => boolean) {
  pending = dirty;
  inject(DestroyRef).onDestroy(() => { if (pending === dirty) pending = null; });
}

/** Saved/draft config pair with dirty tracking, save and the unsaved-changes unload guard. Call in an injection context. */
export function configDraft(savedMsg: string, onSaved?: (c: Config) => void) {
  const api = inject(Api);
  const toast = inject(Toast);
  const saved = signal<Config | null>(null);
  const draft = signal<Config | null>(null);
  const failed = signal(false);
  const saving = signal(false);
  const dirty = computed(() => JSON.stringify(draft()) !== JSON.stringify(saved()));
  const load = (c: Config) => {
    saved.set(c);
    draft.set(structuredClone(c));
  };
  const first = () => api.config().then((c) => { load(c); failed.set(false); }, () => failed.set(true));
  void first();
  retryFailed(failed, first);

  // a change on its way is not unsaved; if it fails, the toast says so on any screen
  trackUnsaved(() => dirty() && !saving());
  const unload = (e: BeforeUnloadEvent) => dirty() && e.preventDefault();
  window.addEventListener('beforeunload', unload);
  inject(DestroyRef).onDestroy(() => window.removeEventListener('beforeunload', unload));

  return {
    saved, draft, failed, saving, dirty,
    /** Takes over a part the server has changed by itself; other edits stay. */
    async adopt(copy: (from: Config, to: Config) => void) {
      const now = await api.config();
      saved.set(now);
      editDraft(draft, (d) => copy(structuredClone(now), d));
    },
    discard: () => draft.set(structuredClone(saved()!)),
    async save() {
      if (!dirty() || saving()) return;
      saving.set(true);
      try {
        load(await api.saveConfig(draft()!));
        onSaved?.(saved()!);
        toast.show(savedMsg);
      } catch (e: any) {
        toast.show(e?.error?.error ?? 'Save failed', 'err');
      } finally {
        saving.set(false);
      }
    },
  };
}
