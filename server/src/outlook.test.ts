import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { athensDay } from '../../shared/src/month.ts';

process.env.BUDGET_DB = ':memory:';
process.env.DEMO = '1'; // seeds from the example config, never the personal one
const { db, getConfig, setConfig } = await import('./db.ts');
const { app } = await import('./main.ts');
const { dailyFacts, noticesOutlook, weeklyFacts } = await import('./outlook.ts');

const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
after(() => server.close());

const call = async (path: string, method = 'GET', body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  assert.doesNotMatch(text, /payee|SECRET/i);
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
};

const dayIn = (days: number) => athensDay(new Date(Date.now() + days * 86_400_000).toISOString());
const add = (daysAgo: number, cents: number, note: string, { grp = 'Fun', type = 'Expenses', category = '' } = {}) => {
  const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  db.prepare(`INSERT INTO records (source, account, category, amount_cents, type, note, payee, date_utc, is_dup, grp, month)
    VALUES ('api', 'Main Bank', ?, ?, ?, ?, 'SECRET PAYEE', ?, 0, ?, ?)`)
    .run(category, type === 'Income' ? cents : -cents, type, note, date, grp, athensDay(date).slice(0, 7));
};
const yearlyBill = (daysAhead: number, label = 'Car insurance', cents = 30_000) => {
  const day = dayIn(daysAhead);
  return { label, cents, month: Number(day.slice(5, 7)), day: Number(day.slice(8)) };
};

const base = getConfig();
beforeEach(() => {
  db.exec('DELETE FROM records; DELETE FROM accounts; DELETE FROM notice_dismissed; DELETE FROM core_actuals');
  setConfig({
    ...base,
    allocation: { ...base.allocation, payrollAccount: null, funGroups: ['Fun'], funPerMonth: 10_000 },
    wallet: { ...base.wallet, excludedGroups: ['Transfer', 'Cash withdrawal', 'Investing', 'Loan'], merchantKeywords: [{ keyword: 'espresso', group: 'Coffee' }], completeFrom: null },
  });
});

test('recurring route also lists yearly bills, suggestions and the set aside', async () => {
  setConfig({ ...getConfig(), yearlyBills: [yearlyBill(10)] });
  add(375, 12_000, 'DOMAIN RENEWAL');
  add(10, 12_000, 'DOMAIN RENEWAL');
  const { body } = await call('/api/recurring');
  assert.deepEqual([body.items, body.totalCents], [[], 0]);
  assert.equal(body.yearly.bills[0].nextDay, dayIn(10));
  assert.deepEqual(body.yearly.suggestions.map((s: { label: string; cents: number }) => [s.label, s.cents]), [['DOMAIN RENEWAL', 12_000]]);
  assert.equal(body.yearly.yearCents, 30_000 + base.allocation.annualIrregulars);
  assert.equal(body.yearly.monthCents, Math.ceil(body.yearly.yearCents / 12));
});

test('forecast needs a payroll account with a balance; a loan is a bill, investing is not', async () => {
  assert.deepEqual((await call('/api/forecast')).body, { account: null, forecast: null });
  setConfig({ ...getConfig(), allocation: { ...getConfig().allocation, payrollAccount: 'Main Bank' } });
  assert.deepEqual((await call('/api/forecast')).body, { account: 'Main Bank', forecast: null });

  db.prepare("INSERT INTO accounts (id, name, balance_cents, currency) VALUES ('a', 'Main Bank', 500000, 'USD')").run();
  for (const daysAgo of [70, 40, 10]) {
    add(daysAgo, 25_000, 'HOUSE LOAN', { grp: 'Loan' });
    add(daysAgo, 40_000, 'BROKER BUY', { grp: 'Investing' });
  }
  const { forecast } = (await call('/api/forecast')).body;
  assert.equal(forecast.days[0].cents, 500_000);
  const bills = new Set(forecast.events.filter((e: { kind: string }) => e.kind === 'bill').map((e: { label: string }) => e.label));
  assert.deepEqual([...bills], ['HOUSE LOAN']);
  assert.equal(forecast.perDayCents, 0);
});

test('only salary on the payroll account is expected as pay', async () => {
  db.prepare("INSERT INTO accounts (id, name, balance_cents, currency) VALUES ('a', 'Main Bank', 500000, 'USD')").run();
  const [y, m] = athensDay().split('-').map(Number) as [number, number];
  const income = db.prepare(`INSERT INTO records (source, account, category, amount_cents, type, note, date_utc, is_dup, grp, month)
    VALUES ('api', ?, '', ?, 'Income', '', ?, 0, ?, ?)`);
  for (const back of [1, 2, 3]) {
    const month = new Date(Date.UTC(y, m - 1 - back)).toISOString().slice(0, 7);
    const on = (day: number, cents: number, grp: string, account = 'Main Bank') => income.run(account, cents, `${month}-${day}T10:00:00Z`, grp, month);
    on(15, 120_000, 'Salary');
    on(27, 80_000, 'Salary');
    on(17, 230_000, 'Invoices');
    on(20, 150_000, 'Salary', 'Other Bank');
  }
  setConfig({
    ...getConfig(),
    income: { ...getConfig().income, netSalaryPerMonth: 200_000, bonusMonths: {} },
    allocation: { ...getConfig().allocation, payrollAccount: 'Main Bank' },
    wallet: { ...getConfig().wallet, incomeGroups: ['Salary', 'Invoices', 'Income'] },
  });
  const { forecast } = (await call('/api/forecast')).body;
  const pay = forecast.events.filter((e: { kind: string }) => e.kind === 'income').map((e: { cents: number }) => e.cents);
  assert.deepEqual([...new Set(pay)].sort(), [120_000, 80_000]);
});

test('a dismissed notice stays away', async () => {
  setConfig({ ...getConfig(), yearlyBills: [yearlyBill(10)] });
  const before = (await call('/api/notices')).body as { key: string; kind: string }[];
  const notice = before.find((n) => n.kind === 'yearly')!;
  assert.equal((await call('/api/notices/dismiss', 'POST', { key: notice.key })).status, 204);
  assert.equal((await call('/api/notices/dismiss', 'POST', { key: notice.key })).status, 204);
  assert.deepEqual((await call('/api/notices')).body, before.filter((n) => n.key !== notice.key));
});

test('dismiss rejects a missing, empty or long key', async () => {
  for (const body of [{}, { key: '' }, { key: 5 }, { key: 'x'.repeat(301) }]) assert.equal((await call('/api/notices/dismiss', 'POST', body)).status, 400);
});

test('suggest: keyword, history, nothing', async () => {
  add(30, 500, 'CORNER BAKERY 0012', { grp: 'Kiosk', category: 'Bakery' });
  add(20, 500, 'CORNER BAKERY 0031', { grp: 'Kiosk', category: 'Bakery' });
  add(10, 500, 'CORNER BAKERY', { grp: 'Kiosk', category: 'Food' });
  add(5, 500, 'ESPRESSO BAR', { grp: 'Fun', category: 'Cafe' });
  const get = async (note: string) => (await call(`/api/suggest?note=${encodeURIComponent(note)}`)).body;
  assert.deepEqual(await get('corner bakery'), { group: 'Kiosk', category: 'Bakery' });
  assert.deepEqual(await get('espresso bar'), { group: 'Coffee', category: 'Cafe' });
  assert.deepEqual(await get('unknown place'), { group: null, category: null });
  assert.deepEqual(await get(''), { group: null, category: null });
  // one letter off, or heard in Greek letters
  add(5, 500, 'Iron Temple', { grp: 'Kiosk', category: 'Bakery' });
  assert.deepEqual(await get('iron temble'), { group: 'Kiosk', category: 'Bakery', name: 'Iron Temple' });
  add(5, 500, 'Vodafone', { grp: 'Kiosk', category: 'Bakery' });
  assert.deepEqual(await get('βόνταφον'), { group: 'Kiosk', category: 'Bakery', name: 'Vodafone' });
});

test('weekly facts: over budget, bills of the next seven days', () => {
  setConfig({ ...getConfig(), yearlyBills: [yearlyBill(6), yearlyBill(7, 'Road tax')] });
  // below the one-off limit, so all of it is fun
  for (const name of ['BIG NIGHT', 'BIGGER NIGHT', 'LATE NIGHT']) add(0, 9_900, name);
  const facts = weeklyFacts();
  assert.deepEqual([facts.budget, facts.billsDue], ['over', 1]);
});

test('config: yearly bills and weekly summary are validated and optional', async () => {
  const cfg = getConfig();
  const ok = { label: 'Domain', cents: 1200, month: 2, day: 29 };
  const put = async (patch: object) => (await call('/api/config', 'PUT', { ...cfg, ...patch })).status;
  assert.equal(await put({ yearlyBills: [ok], weeklySummary: false }), 200);
  assert.equal(await put({}), 200);
  const bad = [
    { yearlyBills: {} }, { yearlyBills: Array(101).fill(ok) }, { yearlyBills: [null] }, { yearlyBills: [{ ...ok, label: ' ' }] },
    { yearlyBills: [{ ...ok, label: 'x'.repeat(301) }] }, { yearlyBills: [{ ...ok, cents: 0 }] }, { yearlyBills: [{ ...ok, cents: 1.5 }] },
    { yearlyBills: [{ ...ok, month: 13 }] }, { yearlyBills: [{ ...ok, day: 30 }] }, { yearlyBills: [{ ...ok, month: 4, day: 31 }] }, { weeklySummary: 'yes' },
  ];
  for (const patch of bad) assert.equal(await put(patch), 400, JSON.stringify(patch).slice(0, 80));
});

test('daily facts: bills tomorrow, yearly bills in a week, the last sync', () => {
  setConfig({ ...base, yearlyBills: [yearlyBill(1, 'A'), yearlyBill(7, 'B'), yearlyBill(8, 'C')] });
  db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('last_sync', '2026-01-01T00:00:00.000Z')").run();
  assert.deepEqual(dailyFacts(), { billsTomorrow: 1, yearlyInWeek: 1, paidOn: null, lastSync: '2026-01-01T00:00:00.000Z' });
});

test('the count notice goes with a new count, and needs a shown Cash account', () => {
  const count = (daysAgo: number) => db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('cash_count', ?)")
    .run(JSON.stringify({ cents: 100, at: new Date(Date.now() - daysAgo * 86_400_000).toISOString() }));
  const counts = () => noticesOutlook().filter((n) => n.kind === 'count').length;
  count(8);
  assert.equal(counts(), 1);
  count(0);
  assert.equal(counts(), 0);
  count(9);
  setConfig({ ...base, allocation: { ...base.allocation, hiddenAccounts: ['Cash'] } });
  assert.equal(counts(), 0);
  db.prepare("DELETE FROM sync_state WHERE key='cash_count'").run();
});

test('config: the new alert switches and cash buttons are validated and optional', async () => {
  const put = async (over: object) => (await call('/api/config', 'PUT', { ...base, ...over })).status;
  assert.equal(await put({ billReminders: false, paydayAlert: true, cashButtons: [{ label: 'Haircut', cents: 1500 }] }), 200);
  assert.equal(await put({}), 200);
  for (const bad of [
    { billReminders: 'yes' }, { paydayAlert: 1 }, { cashButtons: {} }, { cashButtons: [null] },
    { cashButtons: [{ label: ' ', cents: 1 }] }, { cashButtons: [{ label: 'x'.repeat(61), cents: 1 }] },
    { cashButtons: [{ label: 'x', cents: 0 }] }, { cashButtons: [{ label: 'x', cents: 1.5 }] },
    { cashButtons: Array(13).fill({ label: 'x', cents: 1 }) },
  ]) assert.equal(await put(bad), 400, JSON.stringify(bad));
});
