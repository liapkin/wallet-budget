import { TestBed } from '@angular/core/testing';
import { Actuals } from './actuals';
import { fmt } from './format';
import { config, mount, month } from './testing/fixtures';

const cfg = () => {
  const c = config();
  c.coreExpenses = [
    { key: 'rent', label: 'Rent', plan: 50000, source: 'wallet:Housing' },
    { key: 'cleaner', label: 'Cleaner', plan: 8000, source: 'manual' },
    { key: 'vet', label: 'Vet', plan: 3000, source: 'manual', standing: false },
  ] as typeof c.coreExpenses;
  return c;
};
const cell = (cents: number) => ({ cents, count: 1 });
const data = {
  '/api/summary': {
    spend: { [month]: { Housing: cell(52000), Other: cell(9000) } },
    income: {},
    // 20.00 of Housing and 40.00 of Other are linked to the cleaner
    linked: { [month]: { cleaner: { Housing: 2000, Other: 4000 } } },
  },
  '/api/config': cfg(),
  '/api/actuals': { [month]: { rent: 700 } },
};

describe('core actuals', () => {
  beforeEach(() => {
    const p = HTMLDialogElement.prototype;
    p.showModal = function () { this.setAttribute('open', ''); };
    p.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
  });

  it('shows linked amounts on the cards and the same numbers in the year table', async () => {
    const el = await mount(Actuals, data);
    const [rent, cleaner] = [...el.querySelectorAll('.card.line')];
    expect(rent!.querySelector('.big')!.textContent).toBe(fmt(50700));
    expect(rent!.textContent).not.toContain('from linked transactions');
    expect(cleaner!.querySelector('.big')!.textContent).toBe(fmt(6000));
    expect(cleaner!.textContent).toContain('From linked transactions');
    expect(cleaner!.querySelector('input')).toBeNull();

    const cells = [...el.querySelectorAll('tr.cur td')].slice(1);
    // the typed 7.00 stays in the input and is not in the sum
    expect(cells[0]!.querySelector('.wsum')!.textContent).toBe(fmt(50000));
    expect(cells[0]!.querySelector('input')!.value).toBe('7');
    expect(cells[1]!.querySelector('.wsum')!.textContent).toBe(fmt(6000));
    expect(cells[1]!.querySelector('input')).toBeNull();
    expect(cells[2]!.querySelector('.wsum')).toBeNull();
  });

  it('opens a line and gets focus back on close, including a line without a card', async () => {
    const el = await mount(Actuals, data);
    document.body.appendChild(el);
    expect(el.querySelectorAll('.card.line')).toHaveLength(2);
    const settle = async () => {
      for (let i = 0; i < 4; i++) { TestBed.tick(); await new Promise((r) => setTimeout(r, 0)); }
    };
    for (const label of ['Cleaner', 'Vet']) {
      const button = el.querySelector<HTMLButtonElement>(`button[aria-label="Transactions for ${label}"]`)!;
      button.click();
      await settle();
      expect(el.querySelector('app-core-link h2')!.textContent).toContain(label);
      el.querySelector<HTMLDialogElement>('dialog')!.close();
      await settle();
      expect(el.querySelector('app-core-link')).toBeNull();
      expect(document.activeElement).toBe(button);
    }
  });
});
