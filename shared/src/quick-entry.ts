const WEEKDAYS = [
  ['sunday', 'sun', 'κυριακη'], ['monday', 'mon', 'δευτερα'], ['tuesday', 'tue', 'τριτη'], ['wednesday', 'wed', 'τεταρτη'],
  ['thursday', 'thu', 'πεμπτη'], ['friday', 'fri', 'παρασκευη'], ['saturday', 'sat', 'σαββατο'],
];
const DAYS_AGO = new Map([['today', 0], ['σημερα', 0], ['yesterday', 1], ['χθες', 1], ['χτες', 1], ['προχθες', 2], ['προχτες', 2]]);
const CURRENCY = '(?:€|\\$|eur|euro|ευρω)';
const CURRENCY_ONLY = new RegExp(`^${CURRENCY}$`);
const AMOUNT = new RegExp(`^${CURRENCY}?(\\d+)(?:[.,](\\d+))?${CURRENCY}?$`);
const DATE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/;

const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const iso = (y: number, m: number, d: number): string => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

// the day a token names; undefined = not a date, null = shaped like one but impossible
function dayOf(token: string, today: string): string | null | undefined {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const ago = DAYS_AGO.get(token);
  if (ago !== undefined) return iso(y, m, d - ago);
  const weekday = WEEKDAYS.findIndex((names) => names.includes(token));
  if (weekday >= 0) return iso(y, m, d - ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() - weekday + 7) % 7));
  const match = DATE.exec(token);
  if (!match) return undefined;
  const [day, month, year] = [Number(match[1]), Number(match[2]), match[3]];
  const exists = (yy: number) => iso(yy, month, day).slice(5) === `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (year) return exists(Number(year)) ? iso(Number(year), month, day) : null;
  // 8 years back reaches the previous 29/2 even across a skipped leap year
  for (let yy = y; yy >= y - 8; yy--) if (exists(yy) && iso(yy, month, day) <= today) return iso(yy, month, day);
  return null;
}

/** One typed line such as "coffee 3,50 yesterday"; null unless it has both a note and an amount. */
export function parseEntry(text: string, today: string): { note: string; cents: number; day: string } | null {
  const tokens = text.split(/\s+/).filter(Boolean);
  const keys = tokens.map(plain);
  let day: string | undefined;
  for (let i = 0; i < keys.length; i++) {
    // a leading "sun" or "mon" starts a note (sun cream), not a date
    const found = i === 0 && /^[a-z]{3}$/.test(keys[i]!) ? undefined : dayOf(keys[i]!, today);
    if (found === null) return null;
    if (found === undefined || day) continue;
    day = found;
    keys[i] = tokens[i] = '';
  }
  const at = keys.map((k) => AMOUNT.test(k)).lastIndexOf(true);
  if (at < 0) return null;
  const [, whole, fraction = ''] = AMOUNT.exec(keys[at]!)!;
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (fraction.length > 2 || cents <= 0 || cents >= 100_000_000) return null;
  tokens[at] = '';
  const currency = [at + 1, at - 1].find((i) => CURRENCY_ONLY.test(keys[i] ?? ''));
  if (currency !== undefined) tokens[currency] = '';
  const note = tokens.filter(Boolean).join(' ');
  return note ? { note, cents, day: day ?? today } : null;
}
