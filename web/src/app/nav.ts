import type { IconName } from './ui/icons';

export const NAV: { label: string; items: { path: string; label: string; icon: IconName; badge?: boolean }[] }[] = [
  { label: 'Overview', items: [{ path: 'month', label: 'Month', icon: 'calendar' }, { path: 'history', label: 'History', icon: 'history' }, { path: 'inbox', label: 'Inbox', icon: 'inbox', badge: true }] },
  {
    label: 'Money',
    items: [
      { path: 'records', label: 'Records', icon: 'list' }, { path: 'cash', label: 'Cash', icon: 'cash' }, { path: 'budget', label: 'Budget', icon: 'sliders' },
      { path: 'actuals', label: 'Core actuals', icon: 'wallet' }, { path: 'forecast', label: 'Forecast', icon: 'chart' }, { path: 'recurring', label: 'Recurring', icon: 'repeat' },
      { path: 'owed', label: 'Owed', icon: 'arrowRight' },
      { path: 'investing', label: 'Investing', icon: 'trend' },
      { path: 'goals', label: 'Goals', icon: 'goals' }, { path: 'crypto', label: 'Crypto', icon: 'coin' }, { path: 'etfs', label: 'ETFs', icon: 'etf' },
    ],
  },
  { label: 'Insights', items: [{ path: 'networth', label: 'Net worth', icon: 'networth' }, { path: 'year', label: 'Year', icon: 'calendar' }] },
  { label: 'Food', items: [{ path: 'meals', label: 'Meals', icon: 'utensils' }, { path: 'groceries', label: 'Groceries', icon: 'groceries' }] },
  { label: 'Health', items: [{ path: 'habits', label: 'Habits', icon: 'check' }] },
  { label: 'App', items: [{ path: 'settings', label: 'Settings', icon: 'settings' }] },
];
