import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { athensDay } from '../../shared/src/month.ts';

process.env.BUDGET_DB = ':memory:';
process.env.DEMO = '1'; // seeds from the example config, never the personal one
const { db, getConfig, setConfig } = await import('./db.ts');
const { app } = await import('./main.ts');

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

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const add = (date: string, cents: number, { account = 'Bank', grp = 'Fun', type = 'Expenses', payment = 'CASH', month = athensDay(date).slice(0, 7) } = {}) =>
  db.prepare(`INSERT INTO records (source, account, category, amount_cents, type, payment_type, note, payee, date_utc, is_dup, grp, month)
    VALUES ('api', ?, '', ?, ?, ?, 'n', 'SECRET PAYEE', ?, 0, ?, ?)`).run(account, cents, type, payment, date, grp, month);
const account = (name: string, cents: number) => db.prepare("INSERT INTO accounts (id, name, balance_cents, currency, updated_at) VALUES (?, ?, ?, 'EUR', '')").run(name, name, cents);
const monthBack = (n: number) => {
  const [y, m] = athensDay().split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7);
};
const spendIn = (back: number, cents: number) => add(`${monthBack(back)}-10T10:00:00.000Z`, -cents, { grp: 'Fun' });

beforeEach(() => {
  db.exec('DELETE FROM records; DELETE FROM accounts; DELETE FROM sync_state; DELETE FROM month_close; DELETE FROM core_actuals; DELETE FROM notice_dismissed');
  const cfg = getConfig();
  cfg.income.netSalaryPerMonth = 200_000;
  cfg.income.bonusMonths = {};
  cfg.coreExpenses = [];
  cfg.yearlyBills = [];
  cfg.allocation.funPerMonth = 10_000;
  cfg.allocation.funGroups = ['Fun'];
  cfg.allocation.hiddenAccounts = [];
  cfg.allocation.payrollAccount = 'Payroll';
  cfg.wallet.completeFrom = null;
  cfg.caps = { ...cfg.caps, applyFrom: '2020-01-01', bufferMonth: null, groups: {} };
  if (!cfg.wallet.groups.includes('Fun')) cfg.wallet.groups.push('Fun');
  setConfig(cfg);
});

test('village: finished good months, old ones seen at first, new ones kept and flagged until seen', async () => {
  spendIn(0, 100);
  spendIn(2, 100);
  spendIn(3, 50_000); // over
  spendIn(7, 100); // too old to count
  assert.deepEqual((await call('/api/village')).body, { months: [monthBack(2)], items: ['path'], newest: null });
  spendIn(1, 100);
  const next = { months: [monthBack(2), monthBack(1)], items: ['path', 'fence'], newest: 'fence' };
  assert.deepEqual((await call('/api/village')).body, next);
  assert.equal((await call('/api/village/seen', 'POST')).status, 204);
  spendIn(1, 50_000);
  assert.deepEqual((await call('/api/village')).body, { ...next, newest: null });
});

test('village: months before completeFrom are not judged', async () => {
  const cfg = getConfig();
  cfg.wallet.completeFrom = monthBack(1);
  setConfig(cfg);
  spendIn(2, 100);
  spendIn(1, 100);
  assert.deepEqual((await call('/api/village')).body.months, [monthBack(1)]);
});

test('summary: single buys of 100 or more, without duplicates and linked core costs', async () => {
  spendIn(1, 9_999);
  spendIn(1, 10_000);
  spendIn(1, 25_000);
  const linked = Number(add(`${monthBack(1)}-11T10:00:00.000Z`, -30_000).lastInsertRowid);
  db.prepare("INSERT INTO core_links (record_id, key) VALUES (?, 'rent')").run(linked);
  assert.deepEqual((await call('/api/summary')).body.big, { [monthBack(1)]: { Fun: 35_000 } });
  db.exec('DELETE FROM core_links');
});

test('village: income above the salary covers spend above the plan', async () => {
  const month = monthBack(1);
  spendIn(1, 60_000);
  assert.deepEqual((await call('/api/village')).body.months, []);
  // an advance paid the month before, counted in this one, and a bonus
  add(`${monthBack(2)}-28T10:00:00.000Z`, 80_000, { type: 'Income', grp: 'Income', month });
  add(`${month}-15T10:00:00.000Z`, 200_000, { type: 'Income', grp: 'Income' });
  assert.equal((await call('/api/summary')).body.income[month], 280_000);
  assert.deepEqual((await call('/api/village')).body.months, [month]);
});

test('cash: count, pocket, gap, and late-entered old records', async () => {
  assert.equal((await call('/api/cash')).body.hasAccount, false);
  assert.equal((await call('/api/cash/count', 'PUT', { cents: 100 })).status, 400);
  account('Cash', 700);
  add(ago(3), -300, { account: 'Cash' });
  add(ago(2), -100, { account: 'Cash', payment: 'MOBILE_PAYMENT' });
  add(ago(90), -100, { account: 'Cash' });
  const empty = (await call('/api/cash')).body;
  assert.deepEqual([empty.hasAccount, empty.walletCents, empty.count, empty.pocketCents, empty.records.length], [true, 700, null, null, 1]);
  for (const cents of [-1, 1.5, '5', undefined]) assert.equal((await call('/api/cash/count', 'PUT', { cents })).status, 400);
  const first = (await call('/api/cash/count', 'PUT', { cents: 5000 })).body;
  assert.deepEqual([first.gapCents, first.pocketCents, first.count.cents], [null, 5000, 5000]);
  add(ago(1), -900, { account: 'Cash' });
  assert.equal((await call('/api/cash')).body.pocketCents, 5000);
  add(new Date(Date.now() + 1000).toISOString(), -400, { account: 'Cash' });
  assert.equal((await call('/api/cash')).body.pocketCents, 4600);
  assert.equal((await call('/api/cash/count', 'PUT', { cents: 4500 })).body.gapCents, 100);
  // one Cash figure everywhere, past days before the count keep Wallet's
  const today = athensDay();
  const snap = db.prepare("INSERT INTO balance_snapshots (day, account, balance_cents) VALUES (?, 'Cash', 700)");
  snap.run('2020-01-01');
  snap.run(today);
  const { pocketCents } = (await call('/api/cash')).body;
  assert.notEqual(pocketCents, 700);
  assert.equal((await call('/api/accounts')).body.find((a: { name: string }) => a.name === 'Cash').balanceCents, pocketCents);
  assert.deepEqual((await call('/api/balances/history')).body.map((r: { balanceCents: number }) => r.balanceCents), [700, pocketCents]);
  const cfg = getConfig();
  cfg.allocation.hiddenAccounts = ['Cash'];
  setConfig(cfg);
  assert.deepEqual((await call('/api/cash')).body, { hasAccount: false, walletCents: null, count: null, pocketCents: null, records: [] });
});

test('group limits: validated on save, noticed when close', async () => {
  const put = (caps: object, extra = {}) => call('/api/config', 'PUT', { ...getConfig(), caps: { ...getConfig().caps, ...caps }, ...extra });
  for (const groups of [{ Nope: 100 }, { Takeout: 100 }, { Fun: 0 }, { Fun: 1.5 }, []]) assert.equal((await put({ groups })).status, 400);
  assert.equal((await put({}, { limitAlerts: 'no' })).status, 400);
  assert.equal((await put({ groups: { Fun: 1000 } }, { limitAlerts: false })).status, 200);
  add(ago(0), -900);
  const notice = (await call('/api/notices')).body.find((n: { kind: string }) => n.kind === 'limit');
  assert.deepEqual([notice.key, notice.cents, notice.refCents], [`limit:Fun:${athensDay().slice(0, 7)}`, 900, 1000]);
});

test('payday: no plan without a payroll balance, else the month-close transfers that are not done', async () => {
  assert.deepEqual((await call('/api/payday')).body, { account: 'Payroll', plan: null });
  account('Payroll', 150_000);
  account('Savings', 0);
  const cfg = getConfig();
  cfg.allocation.goals.emergency = { target: 30_000, accounts: ['Savings'], depositTo: 'Savings', perMonth: 0 };
  cfg.allocation.goals.sinking = { target: 0, accounts: [], depositTo: '', perMonth: 0 };
  cfg.allocation.investmentAccounts = ['Broker'];
  setConfig(cfg);
  add(ago(1), 200_000, { account: 'Payroll', grp: 'Salary', type: 'Income' });
  const { plan } = (await call('/api/payday')).body;
  assert.equal(plan.paidOn, athensDay(ago(1)));
  assert.deepEqual(plan.transfers.map((t: { key: string }) => t.key), ['emergency', 'invest']);
  assert.equal(plan.billsCents + plan.everydayCents + plan.transfers.reduce((s: number, t: { cents: number }) => s + t.cents, 0) + plan.leftCents, 150_000);
  await call(`/api/month-close/${monthBack(1)}`, 'PUT', { done: ['emergency'] });
  assert.deepEqual((await call('/api/payday')).body.plan.transfers.map((t: { key: string }) => t.key), ['invest']);
});
