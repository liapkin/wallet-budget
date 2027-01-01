import { Component, DestroyRef, inject, output, signal } from '@angular/core';
import { Api } from '../api';
import { Icon } from './icons';
import { Toast } from './toast';

const RATE = 16_000;
const MAX_MS = 30_000;

/** Mono 16-bit WAV; null when nothing louder than a quiet room was recorded (the model invents words for silence). */
export function wav(samples: Float32Array): Blob | null {
  if (!samples.some((s) => Math.abs(s) > 0.01)) return null;
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32_767, true));
  return new Blob([view], { type: 'audio/wav' });
}

/** Tap, speak, tap again. Phones record in different formats, so the sound is converted here to one they all share. */
@Component({
  selector: 'app-mic',
  imports: [Icon],
  template: `
    <button type="button" [class.live]="state() === 'on'" [disabled]="state() === 'busy'" [attr.aria-pressed]="state() === 'on'" (click)="toggle()">
      <app-icon name="mic" [size]="16" /> {{ state() === 'on' ? 'Done' : state() === 'busy' ? 'Listening back…' : 'Say it' }}
    </button>
  `,
  styles: `
    button { min-height: 44px; white-space: nowrap; }
    button.live { color: var(--bad); border-color: var(--bad); background: var(--surface); }
  `,
})
export class Mic {
  /** `other`: the same words as understood in the other language. */
  readonly heard = output<{ text: string; other?: string }>();
  protected state = signal<'off' | 'on' | 'busy'>('off');
  private api = inject(Api);
  private toast = inject(Toast);
  private recorder?: MediaRecorder;
  private timer?: ReturnType<typeof setTimeout>;
  private gone = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      this.cancel();
    });
  }

  /** Stops listening and throws the sound away. */
  cancel() {
    const recorder = this.recorder;
    this.recorder = undefined;
    clearTimeout(this.timer);
    if (recorder?.state === 'recording') recorder.stop();
    recorder?.stream.getTracks().forEach((t) => t.stop());
    this.state.set('off');
  }

  protected async toggle() {
    if (this.state() === 'on') return this.recorder?.stop();
    this.state.set('busy');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      this.state.set('off');
      return this.toast.show((e as Error).name === 'NotAllowedError' ? 'Allow the microphone for this app to use voice' : 'No microphone found', 'err');
    }
    // closed while the phone was asking for permission
    if (this.gone || this.state() !== 'busy') return stream.getTracks().forEach((t) => t.stop());
    const recorder = (this.recorder = new MediaRecorder(stream));
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      clearTimeout(this.timer);
      if (this.recorder === recorder) void this.send(new Blob(parts), recorder);
    };
    recorder.start();
    this.timer = setTimeout(() => recorder.stop(), MAX_MS);
    this.state.set('on');
  }

  private async send(recording: Blob, recorder: MediaRecorder) {
    this.state.set('busy');
    try {
      const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await recording.arrayBuffer());
      const file = wav(sound.getChannelData(0));
      const heard = file && (await this.api.transcribe(file));
      if (this.recorder !== recorder) return; // closed meanwhile
      if (heard?.text) this.heard.emit(heard);
      else this.toast.show('Nothing heard. Try again closer to the phone.', 'err');
    } catch (e) {
      if (this.recorder === recorder) this.toast.show((e as any)?.error?.error ?? 'Could not understand the recording', 'err');
    } finally {
      if (this.recorder === recorder) this.state.set('off');
    }
  }
}
