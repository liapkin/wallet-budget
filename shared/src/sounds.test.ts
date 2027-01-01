import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soundsLike } from './sounds.ts';

const past = ['Iron Temple', 'Iron Temple', 'LIDL HELLAS 0231', 'Σκλαβενίτης', 'Coffee Lab', 'Toy Shop', 'Vodafone'].map((note) => ({ note }));
const found = (said: string) => soundsLike(said, past)?.match.note ?? null;

const cases: [string, string | null][] = [
  ['iron temple', 'Iron Temple'], ['Iron tempel', null], ['ironn temble', 'Iron Temple'], 
  ['λιντλ', 'LIDL HELLAS 0231'], ['lidl', 'LIDL HELLAS 0231'], ['sklavenitis', 'Σκλαβενίτης'], ['βόνταφον', 'Vodafone'], ['coffeelab', 'Coffee Lab'],
  ['barber', null], ['toy', null], ['iron', 'Iron Temple'], ['shoes', null], ['', null], ['temple run', null],
];
for (const [said, want] of cases) test(`${JSON.stringify(said)} sounds like ${want}`, () => assert.equal(found(said), want));

test('says whether the whole name was meant', () => {
  assert.equal(soundsLike('iron temble', past)!.whole, true);
  assert.equal(soundsLike('lidl', past)!.whole, false);
});
