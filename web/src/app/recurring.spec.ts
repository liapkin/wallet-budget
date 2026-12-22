import { Recurring } from './recurring';
import { mount } from './testing/fixtures';

const item = { merchant: 'stream', note: 'Streaming', group: 'Subscriptions', cents: 1200, lastDay: '2026-01-05', nextDay: '2026-02-05', count: 4, rise: { fromCents: 1000, toCents: 1200 } };

describe('recurring', () => {
  it('lists payments with the group link and marks a rise', async () => {
    const el = await mount(Recurring, { '/api/recurring': { items: [item], totalCents: 1200 } });
    const text = el.textContent!;
    expect(text).toContain('Streaming');
    expect(text).toContain('Thu 5 Feb');
    expect(text).toContain('days late');
    expect(el.querySelector('.rise')?.textContent).toContain('up from');
    expect(el.querySelector('.group a')?.getAttribute('href')).toBe('/analysis/Subscriptions');
    expect([...el.querySelectorAll('.kpi .value')].at(-1)!.textContent).toBe('1');
  });

  it('shows the empty state', async () => {
    const el = await mount(Recurring, { '/api/recurring': { items: [], totalCents: 0 } });
    expect(el.textContent).toContain('No recurring payments yet');
    expect(el.querySelector('table')).toBeNull();
  });
});
