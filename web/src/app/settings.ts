import { Component, computed, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Config, Currency } from '../../../shared/src/types.ts';
import { Api } from './api';
import { currency } from './format';
import { demoMode, enterDemo, exitDemo } from './ui/demo';
import { hidden, togglePrivacy } from './ui/privacy';
import { Refresh } from './ui/refresh';
import { setTheme, theme } from './ui/theme';
import { Toast } from './ui/toast';
import { alwaysAnimate, setAlwaysAnimate } from './ui/viewport';

const ALERTS = [
  { key: 'weeklySummary', css: 'weekly', name: 'Weekly summary', help: 'Sunday at 18:00.' },
  { key: 'billReminders', css: 'bills', name: 'Bill reminders', help: 'The morning before a bill is due, and a week before a yearly one.' },
  { key: 'paydayAlert', css: 'payday', name: 'Payday alert', help: 'One notification when your pay arrives.' },
  { key: 'limitAlerts', css: 'limits', name: 'Spending limit alerts', help: 'One notification when a limit is close.' },
  { key: 'askOnPhone', css: 'ask', name: 'Ask what a payment was', help: 'Up to two questions a day about unclear payments, answered from the notification. These show the amount and the shop on your lock screen.', optIn: true },
] as const satisfies { key: keyof Config; css: string; name: string; help: string; optIn?: true }[];
type Alert = (typeof ALERTS)[number];
const isOn = (a: Alert, config: Partial<Config>): boolean => ('optIn' in a ? config[a.key] === true : config[a.key] !== false);
const switches = (config: Partial<Config>) => Object.fromEntries(ALERTS.map((a) => [a.key, isOn(a, config)])) as Record<Alert['key'], boolean>;

@Component({
  selector: 'app-settings',
  imports: [RouterLink],
  styles: `
    .alert, .habits, .demo { min-height: 44px; }
    .habits { display: inline-flex; align-items: center; }
    @media (max-width: 640px) { select { width: 100%; } }
    @media (hover: none) { .shortcut { display: none; } }
  `,
  template: `
    <div class="page-head"><h1>Settings</h1></div>
    <section class="card">
      <h2>Currency</h2>
      <p>Current database currency: {{ currency() }}</p>
      <label class="field" for="currency">Database currency</label>
      <select id="currency" [value]="selected()" [disabled]="blocked()" (change)="chooseCurrency($event)">
        <option value="EUR">EUR — Euro (€)</option>
        <option value="USD">USD — US dollar ($)</option>
      </select>
      <p class="muted">Choose before adding data. Currency locks after records, accounts or core actuals are stored. Existing EUR history stays EUR; demo uses USD. Changing currency never converts amounts. Wallet is available only for EUR.</p>
      @if (refresh.demo() === true) {
        <p class="muted">Demo currency is locked to USD.</p>
      } @else if (refresh.currencyLocked()) {
        <p class="muted">Database currency is locked.</p>
      }
      @if (loading() && !error()) { <p role="status">Loading currency settings…</p> }
      @if (error()) { <p class="err" role="alert">{{ error() }}</p> }
      <button class="primary" type="button" [disabled]="blocked() || selected() === currency()" (click)="save()">{{ saving() ? 'Saving…' : 'Save currency' }}</button>
    </section>
    <section class="card">
      <h2>Appearance</h2>
      <label class="field" for="theme">Theme</label>
      <select id="theme" [value]="theme()" (change)="chooseTheme($event)">
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
      <p class="muted">Applies immediately on this browser.<span class="shortcut"> Shift+T also switches theme.</span></p>
      <label class="switch"><input type="checkbox" [checked]="hidden()" (change)="togglePrivacy()" /> Hide amounts</label>
      <p class="muted">Applies immediately on this browser.<span class="shortcut"> Shift+H also toggles hidden amounts.</span></p>
      <label class="switch"><input type="checkbox" [checked]="alwaysAnimate()" (change)="setAlwaysAnimate($any($event.target).checked)" /> Always animate</label>
      <p class="muted">Keeps rain, clouds and Pip moving when this device has animations turned off.</p>
    </section>
    <section class="card">
      <h2>Notifications</h2>
      @for (a of alerts; track a.key) {
        <label [class]="'switch alert ' + a.css"><input type="checkbox" [checked]="on()[a.key]" [disabled]="alertsBlocked()" (change)="setAlert(a, $event)" /> {{ a.name }}</label>
        <p class="muted">{{ a.help }}</p>
      }
      <p class="muted">Sent to devices with reminders turned on. No amounts, shops or group names, except in the questions about payments. The app also tells you when syncing has stopped.</p>
      @if (localOnly()) { <p class="muted">{{ demoMode() ? 'Not available in demo mode.' : 'Available in the hosted app only.' }}</p> }
      <a class="habits" routerLink="/habits">Turn reminders on in Habits</a>
    </section>
    @if (refresh.demoSwitch()) {
      <section class="card">
        <h2>Demo mode</h2>
        <label class="switch demo"><input type="checkbox" [checked]="demoMode()" (change)="setDemo($event)" /> Show demo data</label>
        <p class="muted">Made-up data to show others. Your data is untouched, and the demo starts fresh each day.</p>
      </section>
    }
  `,
})
export class Settings {
  private api = inject(Api);
  private toast = inject(Toast);
  protected refresh = inject(Refresh);
  protected currency = currency;
  protected demoMode = demoMode;
  protected theme = theme;
  protected hidden = hidden;
  protected togglePrivacy = togglePrivacy;
  protected alwaysAnimate = alwaysAnimate;
  protected setAlwaysAnimate = setAlwaysAnimate;
  protected selected = signal<Currency>(currency());
  protected loading = signal(true);
  protected saving = signal(false);
  protected error = signal('');
  protected alerts = ALERTS;
  protected on = signal(switches({}));
  private savingAlert = signal(false);
  private push = resource({ loader: () => this.api.pushKey() });
  /** No push key means no server that can send. */
  protected localOnly = computed(() => this.push.hasValue() && this.push.value()!.key === null);
  protected alertsBlocked = computed(() => this.loading() || this.saving() || this.savingAlert() || this.localOnly());
  protected blocked = computed(() => this.loading() || this.saving() || this.savingAlert() || this.refresh.currencyLocked() || this.refresh.demo() !== false);

  constructor() {
    this.api.config().then(
      (config) => { this.selected.set(config.currency ?? 'EUR'); this.on.set(switches(config)); this.loading.set(false); },
      () => this.error.set('Failed to load currency settings. Reload to retry.'),
    );
  }

  protected chooseCurrency(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    if (!this.blocked() && (value === 'EUR' || value === 'USD')) this.selected.set(value);
  }

  protected setDemo(event: Event) {
    if ((event.target as HTMLInputElement).checked) enterDemo();
    else exitDemo();
  }

  protected chooseTheme(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'light' || value === 'dark') setTheme(value);
  }

  protected async setAlert(alert: Alert, event: Event) {
    const { key, name } = alert;
    const box = event.target as HTMLInputElement;
    const on = box.checked;
    if (this.alertsBlocked()) return;
    this.savingAlert.set(true);
    try {
      const saved = await this.api.saveConfig({ ...(await this.api.config()), [key]: on });
      this.on.update((all) => ({ ...all, [key]: isOn(alert, saved) }));
      this.toast.show(`${name} ${on ? 'on' : 'off'}`);
    } catch (e: any) {
      box.checked = !on;
      this.toast.show(e?.error?.error ?? 'Save failed', 'err');
    } finally {
      this.savingAlert.set(false);
    }
  }

  protected async save() {
    if (this.blocked() || this.selected() === currency()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const config = await this.api.config();
      const saved = await this.api.saveConfig({ ...config, currency: this.selected() });
      currency.set(saved.currency ?? 'EUR');
      this.selected.set(currency());
      this.refresh.tick.update((n) => n + 1);
      this.toast.show('Currency saved');
    } catch (e: any) {
      this.error.set(e?.error?.error ?? 'Save failed. Your currency choice has not been applied.');
    } finally {
      this.saving.set(false);
    }
  }
}
