import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_AUDIO, transcribe, type Ai } from '../src/voice.ts';
import { readWrangler } from './wrangler-config.ts';

const post = (body: BodyInit, type = 'audio/wav') => new Request('https://app.test/api/transcribe', { method: 'POST', body, headers: { 'content-type': type } });
const fake = (...answers: Awaited<ReturnType<Ai['run']>>[]) => {
  const asked: Parameters<Ai['run']>[1][] = [];
  const ai: Ai = { run: async (_model, input) => { asked.push(input); return answers[asked.length - 1]!; } };
  return { ai, asked };
};

test('sends the sound as base64 and returns only the words', async () => {
  const { ai, asked } = fake({ text: ' Coffee 3. ', transcription_info: { language: 'en' } });
  const r = await transcribe(post(new Uint8Array([1, 2, 3])), ai);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-demo'), '0');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), { text: 'Coffee 3.' });
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.audio, 'AQID');
});

test('asks again in Greek when a third language was heard', async () => {
  const { ai, asked } = fake({ text: 'x', transcription_info: { language: 'mk' } }, { text: 'καφές 3' });
  assert.deepEqual(await (await transcribe(post(new Uint8Array(4)), ai)).json(), { text: 'καφές 3' });
  assert.deepEqual(asked.map((a) => a.language), [undefined, 'el']);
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
