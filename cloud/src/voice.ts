import { athensDay } from '../../shared/src/month.ts';
import { parseSpoken } from '../../shared/src/quick-entry.ts';

/** The part of the Workers AI binding used here. */
export type Ai = { run(model: '@cf/openai/whisper-large-v3-turbo', input: { audio: string; language?: string; initial_prompt?: string; condition_on_previous_text?: boolean }):
  Promise<Heard> };
type Heard = { text?: string; segments?: { start?: number; end?: number; avg_logprob?: number }[] };

/** 30 seconds of 16 kHz mono 16-bit sound, with room to spare. */
export const MAX_AUDIO = 1_100_000;
// what to expect, each in its own language: a hint in one language pulls speech in the other towards it.
// No amounts: for unclear sound the model can repeat its hint, and that must not look like a cost.
const HINTS = { en: 'Coffee, groceries, fuel, kiosk, souvlaki, euros.', el: 'Καφές, σούπερ μάρκετ, βενζίνη, περίπτερο, λαϊκή, ευρώ.' };

/** How sure the model is of its words, by the length of each part. */
function sureness({ segments = [] }: Heard): number {
  let [sum, seconds] = [0, 0];
  for (const { start = 0, end = 0, avg_logprob } of segments) {
    if (avg_logprob === undefined) continue;
    const length = Math.max(0.1, end - start);
    sum += avg_logprob * length;
    seconds += length;
  }
  return seconds ? sum / seconds : -10;
}

const answer = (status: number, body: object): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-demo': '0' } });

/** Speech in, text out. Neither the sound nor the words are stored or logged. */
export async function transcribe(request: Request, ai: Ai): Promise<Response> {
  if (request.headers.get('content-type') !== 'audio/wav') return answer(415, { error: 'Expected a WAV recording' });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_AUDIO) return answer(413, { error: 'Recording too long' });
  const sound = await request.arrayBuffer();
  if (!sound.byteLength) return answer(400, { error: 'Empty recording' });
  if (sound.byteLength > MAX_AUDIO) return answer(413, { error: 'Recording too long' });
  const audio = Buffer.from(sound).toString('base64');
  // the model often mistakes the language of a few words with an accent, so it is asked in both
  const asked = await Promise.allSettled((['en', 'el'] as const).map((language) =>
    ai.run('@cf/openai/whisper-large-v3-turbo', { audio, language, initial_prompt: HINTS[language], condition_on_previous_text: false })));
  for (const a of asked) if (a.status === 'rejected') console.error('transcription failed:', (a.reason as Error).name); // the message could carry what was said
  const heard = asked.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []));
  if (!heard.length) return answer(502, { error: 'Voice is not available right now. Type it instead.' });
  const today = athensDay();
  const [best, other] = heard
    .map((h) => ({ text: (h.text ?? '').trim().slice(0, 1000), sure: sureness(h) }))
    .map((h) => ({ ...h, cost: parseSpoken(h.text, today).length > 0 }))
    .sort((a, b) => Number(b.cost) - Number(a.cost) || b.sure - a.sure);
  return answer(200, { text: best!.text, ...(other?.text && other.text !== best!.text && { other: other.text }) });
}
