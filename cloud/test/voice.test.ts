import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_AUDIO, transcribe, type Ai } from '../src/voice.ts';
import { parseSpoken } from '../../shared/src/quick-entry.ts';
import { readWrangler } from './wrangler-config.ts';

const post = (body: BodyInit, type = 'audio/wav') => new Request('https://app.test/api/transcribe', { method: 'POST', body, headers: { 'content-type': type } });
const sure = (text: string, avg_logprob: number) => ({ text, segments: [{ start: 0, end: 2, avg_logprob }] });
const fake = (answers: Record<string, Awaited<ReturnType<Ai['run']>>> = {}) => {
  const asked: Parameters<Ai['run']>[1][] = [];
  const ai: Ai = { run: async (_model, input) => { asked.push(input); return answers[input.language!]!; } };
  return { ai, asked };
};
const hear = async (en: [string, number], el: [string, number]) =>
  (await transcribe(post(new Uint8Array([1, 2, 3])), fake({ en: sure(...en), el: sure(...el) }).ai)).json();

test('asks in both languages, each with a hint in that language only', async () => {
  const { ai, asked } = fake({ en: sure(' Coffee 3. ', -0.2), el: sure('Coffee 3.', -0.9) });
  const r = await transcribe(post(new Uint8Array([1, 2, 3])), ai);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-demo'), '0');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), { text: 'Coffee 3.' });
  assert.deepEqual(asked.map((a) => [a.language, a.audio]), [['en', 'AQID'], ['el', 'AQID']]);
  assert.doesNotMatch(asked[0]!.initial_prompt!, /\p{Script=Greek}/u);
  assert.doesNotMatch(asked[1]!.initial_prompt!, /[a-z]/i);
  for (const a of asked) assert.deepEqual(parseSpoken(a.initial_prompt!, '2026-01-05'), [], 'a repeated hint must not look like a cost');
});

test('keeps the reading it is surer of and offers the other', async () => {
  assert.deepEqual(await hear(['barbell 15', -0.3], ['μπάρμπελ 15', -0.8]), { text: 'barbell 15', other: 'μπάρμπελ 15' });
  assert.deepEqual(await hear(['cafes 3', -1.1], ['καφές 3', -0.2]), { text: 'καφές 3', other: 'cafes 3' });
});

test('a reading with a cost in it wins over one without', async () => {
  assert.deepEqual(await hear(['barbell process 15', -0.9], ['βαρβερ επροσσες', -0.3]), { text: 'barbell process 15', other: 'βαρβερ επροσσες' });
});

test('one language failing still gives the other', async (t) => {
  t.mock.method(console, 'error', () => {});
  const ai: Ai = { run: async (_m, { language }) => { if (language === 'el') throw new Error('no'); return sure('fuel 50', -0.2); } };
  assert.deepEqual(await (await transcribe(post(new Uint8Array(4)), ai)).json(), { text: 'fuel 50' });
});

test('refuses other content, nothing and too much without calling the model', async () => {
  const { ai, asked } = fake();
  assert.equal((await transcribe(post('hi', 'text/plain'), ai)).status, 415);
  assert.equal((await transcribe(post(new Uint8Array(0)), ai)).status, 400);
  assert.equal((await transcribe(post(new Uint8Array(MAX_AUDIO + 1)), ai)).status, 413);
  assert.equal(asked.length, 0);
});

test('a failing model gives a plain error and logs no content', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const r = await transcribe(post(new Uint8Array(4)), { run: async () => { throw new Error('secret words'); } });
  assert.equal(r.status, 502);
  assert.doesNotMatch(await r.text() + JSON.stringify(log.mock.calls.map((c) => c.arguments)), /secret/);
});

test('both Workers have the model binding', () => {
  const cfg = readWrangler();
  assert.equal(cfg.ai.binding, 'AI');
  assert.equal(cfg.env.preview.ai.binding, 'AI');
});
