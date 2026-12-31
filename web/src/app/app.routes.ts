import { Routes } from '@angular/router';
import { unsaved } from './ui/config-draft';

const pages: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'month' },
  { path: 'month', loadComponent: () => import('./month').then((m) => m.Month) },
  { path: 'analysis/:group', loadComponent: () => import('./analysis').then((m) => m.Analysis) },
  { path: 'history', loadComponent: () => import('./history').then((m) => m.History) },
  { path: 'inbox', loadComponent: () => import('./inbox').then((m) => m.Inbox) },
  { path: 'networth', loadComponent: () => import('./networth').then((m) => m.NetWorth) },
  { path: 'year', loadComponent: () => import('./year').then((m) => m.Year) },
  { path: 'records', loadComponent: () => import('./records').then((m) => m.Records) },
  { path: 'cash', loadComponent: () => import('./cash').then((m) => m.Cash) },
  { path: 'budget', loadComponent: () => import('./budget-edit').then((m) => m.BudgetEdit) },
  { path: 'actuals', loadComponent: () => import('./actuals').then((m) => m.Actuals) },
  { path: 'forecast', loadComponent: () => import('./forecast').then((m) => m.Forecast) },
  { path: 'recurring', loadComponent: () => import('./recurring').then((m) => m.Recurring) },
  { path: 'owed', loadComponent: () => import('./owed').then((m) => m.Owed) },
  { path: 'meals', loadComponent: () => import('./meals').then((m) => m.MealsComponent) },
  { path: 'groceries', loadComponent: () => import('./groceries').then((m) => m.GroceriesComponent) },
  { path: 'habits', loadComponent: () => import('./habits').then((m) => m.HabitsComponent) },
  { path: 'investing', loadComponent: () => import('./investing').then((m) => m.InvestingComponent) },
  { path: 'goals', loadComponent: () => import('./goals').then((m) => m.GoalsComponent) },
  { path: 'crypto', loadComponent: () => import('./crypto').then((m) => m.CryptoComponent), data: { kind: 'crypto', title: 'Crypto', configKey: 'crypto', import: true } },
  { path: 'etfs', loadComponent: () => import('./crypto').then((m) => m.CryptoComponent), data: { kind: 'etf', title: 'ETFs', configKey: 'etfs', import: false } },
  { path: 'settings', loadComponent: () => import('./settings').then((m) => m.Settings) },
];

// in-app navigation would otherwise drop a config draft silently; beforeunload only covers reloads
const keepDraft = () => !unsaved() || confirm('Discard unsaved changes?');
export const routes: Routes = pages.map((r) => (r.redirectTo ? r : { ...r, canDeactivate: [keepDraft] }));
