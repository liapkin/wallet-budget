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

type Entry = { note: string; cents: number; day: string };

/** The parts of one line; `day` only when the line names one, an empty note when it has none. */
function read(text: string, today: string): { note: string; cents: number; day?: string } | null {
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
  return { note, cents, ...(day && { day }) };
}

/** One typed line such as "coffee 3,50 yesterday"; null unless it has both a note and an amount. */
export function parseEntry(text: string, today: string): Entry | null {
  const entry = read(text, today);
  return entry?.note ? { note: entry.note, cents: entry.cents, day: entry.day ?? today } : null;
}

// number words, without accents; the Greek ones in every gender
const NUMBERS = new Map<string, number>(([
  [1, 'one ενα εναν μια'], [2, 'two δυο'], [3, 'three τρια τρεις'], [4, 'four τεσσερα τεσσερις'], [5, 'five πεντε'], [6, 'six εξι'],
  [7, 'seven εφτα επτα'], [8, 'eight οχτω οκτω'], [9, 'nine εννια εννεα'], [10, 'ten δεκα'], [11, 'eleven εντεκα ενδεκα'], [12, 'twelve δωδεκα'],
  [13, 'thirteen δεκατρια'], [14, 'fourteen δεκατεσσερα'], [15, 'fifteen δεκαπεντε'], [16, 'sixteen δεκαεξι δεκαξι'], [17, 'seventeen δεκαεφτα δεκαεπτα'],
  [18, 'eighteen δεκαοχτω δεκαοκτω'], [19, 'nineteen δεκαεννια δεκαεννεα'], [20, 'twenty εικοσι'], [30, 'thirty τριαντα'], [40, 'forty σαραντα'],
  [50, 'fifty πενηντα'], [60, 'sixty εξηντα'], [70, 'seventy εβδομηντα'], [80, 'eighty ογδοντα'], [90, 'ninety ενενηντα'],
  [100, 'hundred εκατο εκατον'], [200, 'διακοσια'], [300, 'τριακοσια'], [400, 'τετρακοσια'], [500, 'πεντακοσια'],
  [1.5, 'εναμισι μιαμιση'], [2.5, 'δυομισι δυομιση'], [3.5, 'τριαμισι τρεισημισι'], [4.5, 'τεσσεραμισι τεσσερισημισι'], [5.5, 'πεντεμισι'],
  [6.5, 'εξιμισι'], [7.5, 'εφταμισι επταμισι'], [8.5, 'οχτωμισι οκτωμισι'], [9.5, 'εννιαμισι'], [10.5, 'δεκαμισι'], [12.5, 'δωδεκαμισι'],
] as [number, string][]).flatMap(([n, words]) => words.split(' ').map((w): [string, number] => [w, n])));
const SPOKEN_EURO = /^(?:€|\$|eur|euros?|ευρω|ευρα|dollars?)$/;
const SPOKEN_CENT = /^(?:cents?|λεπτα|λεπτο)$/;
const AND = /^(?:and|και|κι|&)$/;
const THEN = /^(?:then|plus|μετα|συν)$/;
const HALF = /^(?:half|μισο|μιση)$/;
/** Words around a cost that are not part of its name; dropped only at the two ends of a note. */
const FILLER = new Set(('i we spent paid pay bought got gave add for on at in the a an of some by with using cash card also last just um uh and then '
  + 'εδωσα πληρωσα ξοδεψα πηρα αγορασα βαλε για στο στη στην στον στα στις σε το τη την τον τα τις με μετρητα καρτα και κι επισης ενα ενας μια').split(' '));
const NUMERIC = /^[€$]?\d+(?:[.,]\d{1,2})?€?$/;

/** Number words and "3 euros 50" as plain amounts: "twelve fifty" is 12.50, "δώδεκα ευρώ" is 12€. */
function numerals(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let value = NUMBERS.get(plain(tokens[i]!));
    if (value === undefined) { out.push(tokens[i]!); continue; }
    let cents = Math.round((value % 1) * 100);
    value = Math.floor(value);
    for (; i + 1 < tokens.length; i++) {
      const joined = value >= 100 && AND.test(plain(tokens[i + 1]!)) ? 1 : 0;
      const next = NUMBERS.get(plain(tokens[i + 1 + joined] ?? ''));
      if (next === undefined || next % 1) break;
      if (next === 100 && value < 10 && !cents) value *= 100;
      else if (!cents && ((value >= 100 && value % 100 === 0 && next < 100) || (value % 100 >= 20 && value % 10 === 0 && next < 10))) value += next;
      else if (!cents && !joined && value < 100 && next >= 10 && next < 100) cents = next;
      else if (cents >= 20 && cents % 10 === 0 && next < 10) cents += next;
      else break;
      i += joined;
    }
    out.push(cents ? `${value}.${String(cents).padStart(2, '0')}` : String(value));
  }
  const done: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const token = out[i]!;
    const key = (k: number) => plain(out[k] ?? '');
    if (!NUMERIC.test(token)) { done.push(token); continue; }
    let amount = token;
    let marked = /[€$]/.test(token);
    if (!marked && SPOKEN_EURO.test(key(i + 1))) { marked = true; i++; }
    if (/^[€$]?\d+€?$/.test(amount)) {
      const skip = AND.test(key(i + 1)) ? 1 : 0;
      const at = i + 1 + skip + (key(i + 1 + skip) === 'a' ? 1 : 0);
      const fraction = /^\d{2}$/.test(key(at)) ? key(at) : HALF.test(key(at)) ? '50' : '';
      const centWord = SPOKEN_CENT.test(key(at + 1));
      // "3 euros 50" is one amount, "3 euros 50 fuel" are two
      if (fraction && (HALF.test(key(at)) || centWord || (marked && at + 1 >= out.length))) {
        amount = `${amount.replace(/[€$]/g, '')}.${fraction}`;
        i = at + (centWord ? 1 : 0);
        if (!marked && SPOKEN_EURO.test(key(i + 1))) i++;
        marked = true;
      } else if (!marked && SPOKEN_CENT.test(key(i + 1))) {
        amount = `0.${amount.padStart(2, '0')}`;
        marked = true;
        i++;
      }
    }
    done.push(marked ? `${amount.replace(/[€$]/g, '')}€` : amount);
  }
  return done;
}

const trimNote = (words: string[]): string[] => {
  let [from, to] = [0, words.length];
  while (from < to && FILLER.has(plain(words[from]!))) from++;
  while (to > from && FILLER.has(plain(words[to - 1]!))) to--;
  return words.slice(from, to);
};

/** What was said, as costs: "laiki 25, coffee 3 and 50 euros fuel yesterday" is three. A note may be empty: an amount alone is still worth showing. */
export function parseSpoken(text: string, today: string): Entry[] {
  const pieces = text
    .replace(/(\d)[.,](\d{3})(?![\d.,]*\d)/g, '$1$2') // 1,200 said aloud is never 1.2
    .replace(/[!?;:"«»…\n]+|[.,](?!\d)/g, ' | ')
    .split('|')
    .flatMap((part) => {
      const out: string[][] = [[]];
      for (const word of numerals(part.split(/\s+/).filter(Boolean))) {
        if (AND.test(plain(word)) || THEN.test(plain(word))) out.push([word]);
        else out.at(-1)!.push(word);
      }
      return out;
    })
    .filter((p) => p.length);

  const isAmount = (w: string) => NUMERIC.test(w);
  const content = (p: string[]) => p.filter((w) => dayOf(plain(w), today) === undefined);
  // a piece without an amount belongs to a neighbour: "five euros, bread" or "bread and milk 5"
  const items: string[][] = [];
  let waiting: string[] = [];
  for (const piece of pieces) {
    const last = items.at(-1);
    if (piece.some(isAmount)) { items.push([...waiting, ...piece]); waiting = []; }
    else if (last && !waiting.length && (isAmount(trimNote(content(last))[0] ?? '') || !content(piece).length)) last.push(...piece);
    else waiting.push(...piece);
  }
  if (waiting.length && items.length) items.at(-1)!.push(...waiting);

  const entries: Entry[] = [];
  let day: string | undefined;
  const push = (words: string[]): boolean => {
    const entry = read(words.join(' '), today);
    if (!entry) return false;
    day = entry.day ?? day; // "yesterday laiki 25, coffee 3": both were yesterday
    entries.push({ note: trimNote(entry.note.split(' ')).join(' '), cents: entry.cents, day: day ?? today });
    return true;
  };
  for (const item of items) {
    const euros = (w: string) => w.endsWith('€') && isAmount(w);
    const lastMarked = item.map(euros).lastIndexOf(true);
    const split = (cuts: number[]) => {
      const lead = item.findIndex((w) => trimNote(content(item))[0] === w);
      const first = cuts.includes(lead);
      const groups = cuts.map((at, k) => {
        const g = first
          ? item.slice(k ? at : 0, cuts[k + 1] ?? item.length)
          : item.slice(k ? cuts[k - 1]! + 1 : 0, k === cuts.length - 1 ? item.length : at + 1);
        return [...g.filter((w) => w !== item[at]), item[at]!]; // the amount goes last, where read() looks for it
      });
      return groups.every((g) => trimNote(content(g.slice(0, -1))).length) ? groups : null;
    };
    const amounts = item.flatMap((w, i) => (isAmount(w) ? [i] : []));
    // with "euros" still to come, a bare number is a count: "2 coffees 5 euros"
    const groups = split(amounts.filter((i) => i >= lastMarked || euros(item[i]!))) ?? split(amounts.filter((i) => euros(item[i]!)));
    if (groups?.length) groups.forEach(push);
    else push(item);
  }
  return entries.slice(0, 10);
}
