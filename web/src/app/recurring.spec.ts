import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { fmt } from './format';
import { Recurring } from './recurring';
import { config, mount, responses } from './testing/fixtures';
import { hidden, togglePrivacy } from './ui/privacy';

const item = { merchant: 'stream', note: 'Streaming', group: 'Subscriptions', cents: 1200, lastDay: '2026-01-05', nextDay: '2026-02-05', count: 4, rise: { fromCents: 1000, toCents: 1200 } };
const insurance = { label: 'Insurance', cents: 24_000, month: 3, day: 1 };
const domain = { label: 'Domain', cents: 1500, month: 1, day: 15 };
const yearly = (over = {}) => ({ bills: [{ ...insurance, nextDay: '2027-03-01' }], suggestions: [domain], yearCents: 24_000, monthCents: 2000, ...over });

const withConfig = (perMonth: number, annualIrregulars = 0) => {
  const c = config();
  c.allocation.goals.sinking.perMonth = perMonth;
  c.allocation.annualIrregulars = annualIrregulars;
  c.yearlyBills = [insurance];
  return c;
};

const show = (over = {}, cfg = withConfig(10_000), items = [item]) =>
  mount(Recurring, { '/api/recurring': { items, totalCents: 1200, yearly: yearly(over) }, '/api/config': cfg });

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Answers the save and the reload after it; returns the config that was sent. */
async function saved(cfg: unknown) {
  const http = TestBed.inject(HttpTestingController);
  let sent: any;
  for (let i = 0; i < 6; i++) {
    TestBed.tick();
    await tick();
    for (const req of http.match(() => true)) {
      if (req.request.method === 'PUT') {
        sent = req.request.body;
        req.flush(sent);
      } else {
        req.flush((req.request.url === '/api/config' ? cfg : { ...(responses()['/api/recurring'] as object), yearly: yearly() }) as object);
      }
    }
  }
  return sent;
}

describe('recurring', () => {
  afterEach(() => { if (hidden()) togglePrivacy(); });

  it('lists payments with the group link and marks a rise', async () => {
    const el = await show();
    const text = el.textContent!;
    expect(text).toContain('Streaming');
    expect(text).toContain('Thu 5 Feb');
    expect(text).toContain('days late');
    expect(el.querySelector('.rise')?.textContent).toContain('up from');
    expect(el.querySelector('.group a')?.getAttribute('href')).toBe('/analysis/Subscriptions');
    expect([...el.querySelectorAll('.kpi .value')].at(-1)!.textContent).toBe('1');
  });

  it('shows a changing amount as a range, and asks about a late bill', async () => {
    const power = { ...item, merchant: 'power', note: 'Power', cents: 7500, rise: null, range: { lowCents: 4000, highCents: 11_000 } };
    const el = await show({}, withConfig(10_000), [power, { ...item, merchant: 'old', note: 'Old club', late: true }] as any);
    const table = el.querySelector('table')!.textContent!;
    expect(table).toContain(`about ${fmt(7500)}`);
    expect(table).toContain(`${fmt(4000)} to ${fmt(11_000)}`);
    expect(table).not.toContain('Old club');
    el.querySelector<HTMLButtonElement>('[aria-label="Ended: Old club"]')!.click();
    await tick();
    const [req] = TestBed.inject(HttpTestingController).match('/api/notices/dismiss');
    expect(req.request.body).toEqual({ key: 'ended:old:2026-01-05' });
  });

  it('shows the empty state and still the yearly bills', async () => {
    const el = await show({}, withConfig(10_000), []);
    expect(el.textContent).toContain('No recurring payments yet');
    expect(el.querySelector('table')).toBeNull();
    expect(el.querySelector('.yearly')?.textContent).toContain('Insurance');
  });

  it('totals the year and names what the sinking fund is short', async () => {
    const el = await show({}, withConfig(500, 3000));
    const text = el.querySelector('.yearly')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain(`${fmt(24_000)} per year. Set aside ${fmt(2000)} a month.`);
    expect(text).toContain(`Your sinking fund gets ${fmt(500)} a month, ${fmt(1500)} short.`);
    expect(text).toContain(`Includes ${fmt(3000)} of other irregular costs from Budget.`);
    expect(text).toContain('Mon 1 Mar');
    expect(text).toContain(`Looks yearly: Domain, ${fmt(1500)}, around 15 Jan`);
  });

  it('stays quiet when the sinking fund covers it', async () => {
    const el = await show();
    expect(el.querySelector('.short')).toBeNull();
    expect(el.textContent).not.toContain('irregular costs');
  });

  it('adds a bill, changing only yearlyBills', async () => {
    const cfg = withConfig(10_000);
    const el = await show({}, cfg);
    const form = el.querySelector('form')!;
    const set = (name: string, value: string) => ((form.elements.namedItem(name) as HTMLInputElement).value = value);
    set('label', ' Road tax ');
    set('amount', '80,50');
    set('day', '31');
    set('month', '12');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(await saved(cfg)).toEqual({ ...cfg, yearlyBills: [insurance, { label: 'Road tax', cents: 8050, month: 12, day: 31 }] });
  });

  it('deletes a bill and adds a suggestion, changing only yearlyBills', async () => {
    const cfg = withConfig(10_000);
    const el = await show({}, cfg);
    el.querySelector<HTMLButtonElement>('[aria-label="Delete Insurance"]')!.click();
    expect(await saved(cfg)).toEqual({ ...cfg, yearlyBills: [] });
    TestBed.tick();
    el.querySelector<HTMLButtonElement>('[aria-label="Add Domain"]')!.click();
    expect(await saved(cfg)).toEqual({ ...cfg, yearlyBills: [insurance, domain] });
  });

  it('leaks no amount while amounts are hidden', async () => {
    togglePrivacy();
    const el = await show({}, withConfig(500, 3000));
    expect(el.textContent).toContain('••••');
    for (const cents of [24_000, 2000, 500, 1500, 3000, 1200]) expect(el.textContent).not.toContain((cents / 100).toFixed(2));
    expect(el.querySelector('.yearly .totals')!.textContent).not.toMatch(/\d/);
  });
});
