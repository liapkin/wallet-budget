import { computed, DestroyRef, effect, Injectable, inject, resource, type ResourceRef, signal, untracked } from '@angular/core';
import type { SyncJob } from '../../../../shared/src/sync-job.ts';
import { Api, type Meta } from '../api';
import { currency } from '../format';
import { Toast } from './toast';

/** A resource that loads again on every `Refresh.tick`, keeping the old value on screen until the new one is there. New `params` start empty. */
export function live<T, P extends {} = true>(options: { params?: () => P | undefined; loader: (given: { params: P }) => Promise<T> }): ResourceRef<T | undefined> {
  const { tick } = inject(Refresh);
  const data = resource<T, P | undefined>({ params: options.params ?? (() => true as unknown as P), loader: ({ params }) => options.loader({ params: params as P }) });
  let seen = untracked(tick);
  effect(() => {
    const now = tick();
    // a load already under way may have started before the change: load again after it
    if (now === seen || data.isLoading()) return;
    seen = now;
    untracked(() => data.reload());
  });
  return data;
}

/** Tries a failed first load again on every `Refresh.tick`, such as when the connection is back. For data that is edited here, which `live()` would replace. */
export function retryFailed(failed: () => boolean, reload: () => void): void {
  const { tick } = inject(Refresh);
  effect(() => {
    tick();
    if (untracked(failed)) untracked(reload);
  });
}

/** Screens load with `live()`, or read `tick()` in their own resource params, to load again after a change or a Wallet fetch. */
@Injectable({ providedIn: 'root' })
export class Refresh {
  readonly tick = signal(0);
  readonly lastFetch = signal<Date | null>(null);
  readonly syncing = signal(false);
  /** `null` means metadata has not confirmed a safe mode yet. */
  readonly demo = signal<boolean | null>(null);
  readonly demoSwitch = signal(false);
  readonly voice = signal(false);
  readonly currencyLocked = signal(true);
  readonly walletAvailable = computed(() => this.demo() === false && currency() === 'EUR');
  private api = inject(Api);
  private toast = inject(Toast);
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private pollGeneration = 0;
  private resumeChecked = false;

  constructor() {
    this.api.onNewer = () => this.tick.update((n) => n + 1);
    inject(DestroyRef).onDestroy(() => {
      this.cancelPolling();
      this.syncing.set(false);
    });
  }

  applyMeta(meta: Meta) {
    currency.set(meta.currency === 'USD' ? 'USD' : 'EUR');
    this.currencyLocked.set(meta.currencyLocked !== false);
    this.demo.set(meta.demo === true);
    this.demoSwitch.set(meta.demoSwitch === true);
    this.voice.set(meta.voice === true);
    if (!this.walletAvailable()) {
      this.cancelPolling();
      this.syncing.set(false);
    }
  }

  bump() {
    this.api.clearCache();
    this.tick.update((n) => n + 1);
    this.lastFetch.set(new Date());
  }

  async fetchWallet() {
    if (!this.walletAvailable() || this.syncing()) return;
    this.cancelPolling();
    const generation = this.pollGeneration;
    this.syncing.set(true);
    try {
      const job = await this.api.sync();
      if (generation === this.pollGeneration) this.accept(job, true);
    } catch (e: any) {
      if (generation !== this.pollGeneration) return;
      this.toast.show(e?.error?.error ?? 'Sync failed', 'err');
      this.syncing.set(false);
    }
  }

  /** Check once after app metadata loads, then continue any server-side job. */
  async resumeWalletSync() {
    if (!this.walletAvailable() || this.resumeChecked) return;
    this.resumeChecked = true;
    const generation = this.pollGeneration;
    try {
      const job = await this.api.syncStatus();
      if (generation === this.pollGeneration && job.status === 'running') {
        this.syncing.set(true);
        this.schedulePoll();
      }
    } catch (e: any) {
      if (generation !== this.pollGeneration) return;
      this.toast.show(e?.error?.error ?? 'Sync status unavailable', 'err');
    }
  }

  private accept(job: SyncJob, notify: boolean) {
    if (job.status === 'running') {
      this.schedulePoll();
      return;
    }
    this.cancelPolling();
    this.syncing.set(false);
    if (!notify || job.status === 'idle') return;
    if (job.status === 'failed') {
      this.toast.show(job.error ?? 'Sync failed', 'err');
      return;
    }
    this.toast.show(`${job.inserted} new, ${job.updated} updated, ${job.deleted} removed`);
    this.bump();
  }

  private schedulePoll() {
    const generation = ++this.pollGeneration;
    clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => void this.poll(generation), 1000);
  }

  private async poll(generation: number) {
    try {
      const job = await this.api.syncStatus();
      if (generation === this.pollGeneration) this.accept(job, true);
    } catch (e: any) {
      if (generation !== this.pollGeneration) return;
      this.cancelPolling();
      this.syncing.set(false);
      this.toast.show(e?.error?.error ?? 'Sync status unavailable', 'err');
    }
  }

  private cancelPolling() {
    this.pollGeneration++;
    clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
  }
}
