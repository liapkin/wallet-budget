import { NetWorth, shelfColumns } from './networth';
import { config, mount } from './testing/fixtures';
import { hidden } from './ui/privacy';

describe('shelfColumns', () => {
  it('scales coins to the largest column and keeps at least one for a positive column', () => {
    const cols = shelfColumns({ S: 1000, A: 1000, B: 1 }, ['S'], ['A', 'B']);
    expect(cols.map((c) => [c.name, c.coins])).toEqual([['Savings', 12], ['A', 12], ['B', 1]]);
  });

  it('gives no coins to zero or negative columns and no percent', () => {
    const cols = shelfColumns({ S: 0, A: -500, B: 3000 }, ['S'], ['A', 'B']);
    expect(cols.find((c) => c.name === 'A')).toMatchObject({ coins: 0, pct: 0 });
    expect(cols.find((c) => c.name === 'Savings')).toMatchObject({ coins: 0, pct: 0 });
    expect(cols.find((c) => c.name === 'B')).toMatchObject({ coins: 12, pct: 100 });
  });

  it('computes percent of the positive sum and adds Other accounts only when positive', () => {
    const cols = shelfColumns({ S: 2000, A: 1000, X: 1000 }, ['S'], ['A']);
    expect(cols.map((c) => [c.name, c.pct])).toEqual([['Savings', 50], ['A', 25], ['Other accounts', 25]]);
    expect(shelfColumns({ S: 2000, A: 2000 }, ['S'], ['A']).map((c) => c.name)).toEqual(['Savings', 'A']);
  });

  it('gives Cash its own column unless it is already counted', () => {
    expect(shelfColumns({ S: 1000, Cash: 500, X: 500 }, ['S'], []).map((c) => [c.name, c.cents])).toEqual([['Savings', 1000], ['Cash', 500], ['Other accounts', 500]]);
    expect(shelfColumns({ S: 1000, Cash: 500 }, ['S', 'Cash'], []).map((c) => [c.name, c.cents])).toEqual([['Savings', 1500]]);
  });

  it('does not count an account twice when it is both in Savings and an investment account', () => {
    const cols = shelfColumns({ S: 1000, A: 500, X: 500 }, ['S', 'A'], ['A']);
    expect(cols.map((c) => [c.name, c.cents])).toEqual([['Savings', 1500], ['Other accounts', 500]]);
  });
});

describe('net worth shelf', () => {
  afterEach(() => (hidden.set(false)));

  const accounts = [
    { id: 'a1', name: 'Main', balanceCents: 4000, currency: 'EUR' },
    { id: 'a2', name: 'Bank', balanceCents: 3000, currency: 'EUR' },
    { id: 'a3', name: 'Broker', balanceCents: 1000, currency: 'EUR' },
  ];
  const cfg = () => {
    const c = config();
    c.allocation.goals.emergency.accounts = ['Bank'];
    c.allocation.investmentAccounts = ['Broker'];
    return c;
  };

  it('renders one aria-hidden stack per column with name, amount and percent', async () => {
    const el = await mount(NetWorth, { '/api/accounts': accounts, '/api/config': cfg() });
    const cols = [...el.querySelectorAll('.shelf .col')];
    expect(cols.map((c) => c.querySelector('.name')!.textContent)).toEqual(['Savings', 'Broker', 'Other accounts']);
    expect(cols[0].querySelectorAll('.stack app-px').length).toBe(9);
    expect(cols[1].querySelectorAll('.stack app-px').length).toBe(3);
    expect(cols[2].querySelector('.pct')).toBeNull();
    expect(cols[2].querySelector('.muted')!.textContent).toBe('50%');
    expect(el.querySelector('.stack')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows equal stacks of 4 and no percent when hidden', async () => {
    hidden.set(true);
    const el = await mount(NetWorth, { '/api/accounts': accounts, '/api/config': cfg() });
    const cols = [...el.querySelectorAll('.shelf .col')];
    expect(cols.map((c) => c.querySelectorAll('.stack app-px').length)).toEqual([4, 4, 4]);
    expect(el.querySelector('.shelf .muted')).toBeNull();
  });
});
