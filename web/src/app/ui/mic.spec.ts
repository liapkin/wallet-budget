import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Api } from '../api';
import { Mic, wav } from './mic';
import { Toast } from './toast';

const loud = new Float32Array([0, 0.5, -1, 2]);

it('writes a mono 16 kHz WAV and nothing for silence', async () => {
  expect(wav(new Float32Array(100))).toBeNull();
  const file = wav(loud)!;
  expect(file.type).toBe('audio/wav');
  expect(file.size).toBe(44 + 8);
});

describe('microphone', () => {
  const stopTrack = vi.fn();
  const transcribe = vi.fn(async () => ({ text: 'coffee 3' }));
  const toast = { show: vi.fn() };
  let samples = loud;

  class Recorder {
    state = 'inactive';
    ondataavailable?: (e: { data: Blob }) => void;
    onstop?: () => void;
    constructor(readonly stream: MediaStream) {}
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['x']) }); this.onstop?.(); }
  }
  const allow = (getUserMedia: () => Promise<unknown>) => vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  const settle = async () => { for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 0)); TestBed.tick(); } };

  const mount = () => {
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { transcribe } }, { provide: Toast, useValue: toast }] });
    const fixture = TestBed.createComponent(Mic);
    const heard: string[] = [];
    fixture.componentInstance.heard.subscribe((t) => heard.push(t.text));
    TestBed.tick();
    const tap = async () => { fixture.nativeElement.querySelector('button').click(); await settle(); };
    return { fixture, heard, tap };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    samples = loud;
    vi.stubGlobal('MediaRecorder', Recorder);
    vi.stubGlobal('OfflineAudioContext', class { async decodeAudioData() { return { getChannelData: () => samples }; } });
    allow(async () => ({ getTracks: () => [{ stop: stopTrack }] }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('gives back what was said and lets go of the microphone', async () => {
    const { heard, tap, fixture } = mount();
    await tap();
    expect(fixture.nativeElement.textContent).toContain('Done');
    await tap();
    expect(heard).toEqual(['coffee 3']);
    expect(stopTrack).toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Say it');
  });

  it('sends nothing when closed or silent', async () => {
    const { heard, tap, fixture } = mount();
    await tap();
    fixture.componentInstance.cancel();
    await settle();
    expect(stopTrack).toHaveBeenCalled();
    samples = new Float32Array(10);
    await tap();
    await tap();
    expect(transcribe).not.toHaveBeenCalled();
    expect(heard).toEqual([]);
    expect(toast.show).toHaveBeenCalledWith(expect.stringContaining('Nothing heard'), 'err');
  });

  it('says what to do when the microphone is blocked', async () => {
    allow(async () => { throw new DOMException('no', 'NotAllowedError'); });
    const { tap, fixture } = mount();
    await tap();
    expect(toast.show).toHaveBeenCalledWith(expect.stringContaining('Allow the microphone'), 'err');
    expect(fixture.nativeElement.textContent).toContain('Say it');
  });
});
