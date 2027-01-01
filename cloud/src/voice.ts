/** The part of the Workers AI binding used here. */
export type Ai = { run(model: '@cf/openai/whisper-large-v3-turbo', input: { audio: string; language?: string; initial_prompt?: string; vad_filter?: boolean; condition_on_previous_text?: boolean }):
  Promise<{ text?: string; transcription_info?: { language?: string } }> };

/** 30 seconds of 16 kHz mono 16-bit sound, with room to spare. */
export const MAX_AUDIO = 1_100_000;
// shows the model the kind of sentence and the spelling to expect
const HINT = 'Λαϊκή 25 ευρώ, καφές 3,50, περίπτερο 5. Souvlaki 12 euros, fuel 50.';

const answer = (status: number, body: object): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-demo': '0' } });

/** Speech in, text out. Neither the sound nor the words are stored or logged. */
export async function transcribe(request: Request, ai: Ai): Promise<Response> {
  if (request.headers.get('content-type') !== 'audio/wav') return answer(415, { error: 'Expected a WAV recording' });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_AUDIO) return answer(413, { error: 'Recording too long' });
  const sound = await request.arrayBuffer();
  if (!sound.byteLength) return answer(400, { error: 'Empty recording' });
  if (sound.byteLength > MAX_AUDIO) return answer(413, { error: 'Recording too long' });
  const input = { audio: Buffer.from(sound).toString('base64'), initial_prompt: HINT, vad_filter: true, condition_on_previous_text: false };
  try {
    let heard = await ai.run('@cf/openai/whisper-large-v3-turbo', input);
    const language = heard.transcription_info?.language;
    // a few words are easily taken for a third language
    if (language && language !== 'el' && language !== 'en') heard = await ai.run('@cf/openai/whisper-large-v3-turbo', { ...input, language: 'el' });
    return answer(200, { text: (heard.text ?? '').trim().slice(0, 1000) });
  } catch (e) {
    console.error('transcription failed:', (e as Error).name); // the message could carry what was said
    return answer(502, { error: 'Voice is not available right now. Type it instead.' });
  }
}
