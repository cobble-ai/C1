/**
 * Prompt 23: the radio edit, the script read out before filming.
 *
 *   Record it yourself  one line at a time; the mic starts only when the person presses record. The spoken part of
 *                       each recording sets its card's length; Whisper (on this computer or in this browser) checks
 *                       it against the script: "That sounded different from the script. Keep it, or redo?"
 *   Have it read        by one of the Mac's own voices, through the bridge on this computer (/voice). No network,
 *                       nothing to download. Hosted and Windows have no voice yet; recording works everywhere.
 */
import { heardShare, SAME_ENOUGH } from "@openreel/core";
import { defaultCompanionDeps, type CompanionDeps } from "../services/source-transcripts/speech-companion";
import { findSpeechSpans } from "../utils/speech-spans";

export interface RadioVoice {
  readonly id: string;
  readonly name: string;
  readonly accent: string;
}

async function voiceHeaders(deps: CompanionDeps): Promise<Record<string, string>> {
  const token = deps.token ? await deps.token() : "";
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** The voices this computer offers (2 or 3), or none: no bridge, not a Mac, or an older bridge. */
export async function listVoices(deps: CompanionDeps = defaultCompanionDeps()): Promise<RadioVoice[]> {
  try {
    const response = await deps.fetch(`${await deps.base()}/voice`, { cache: "no-store", headers: await voiceHeaders(deps), signal: AbortSignal.timeout(4_000) });
    if (!response.ok) return [];
    const body = (await response.json()) as { voices?: unknown };
    return Array.isArray(body.voices)
      ? body.voices.filter((v): v is RadioVoice => Boolean(v) && typeof (v as RadioVoice).id === "string" && typeof (v as RadioVoice).name === "string").map((v) => ({ id: v.id, name: v.name, accent: typeof v.accent === "string" ? v.accent : "" }))
      : [];
  } catch {
    return [];
  }
}

/** One line read by a voice, as WAV audio. */
export async function sayLine(text: string, voice: string, deps: CompanionDeps = defaultCompanionDeps()): Promise<Blob> {
  const response = await deps.fetch(`${await deps.base()}/voice/say`, {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json", ...(await voiceHeaders(deps)) },
    body: JSON.stringify({ text, voice }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(problem.error || "The voice could not read that line. Try again.");
  }
  return response.blob();
}

/** Mono samples of a recording or a voice's WAV, decoded by the browser. */
async function monoSamples(blob: Blob): Promise<{ samples: Float32Array; rate: number; duration: number }> {
  const context = new OfflineAudioContext(1, 1, 16_000);
  const buffer = await context.decodeAudioData(await blob.arrayBuffer());
  const samples = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < channel.length; i++) samples[i] += channel[i] / buffer.numberOfChannels;
  }
  return { samples, rate: buffer.sampleRate, duration: buffer.duration };
}

/** Seconds of speech in a recording: from the first sound to the last, without the silence around it. */
export async function spokenSeconds(blob: Blob): Promise<number> {
  const { samples, rate, duration } = await monoSamples(blob);
  const spans = findSpeechSpans(samples, rate, { minSilence: 0.6, minSpeech: 0.1, maxSpan: 600 });
  if (!spans.length) return 0;
  return Math.max(0.2, Math.min(duration, spans.at(-1)!.end - spans[0].start));
}

export interface RecordingCheck {
  readonly heard: string;
  readonly share: number;
  readonly different: boolean;
}

/** What Whisper heard in a recording, and whether it sounded different from the script. */
export async function checkRecording(blob: Blob, script: string, lineId: string): Promise<RecordingCheck | null> {
  try {
    // The e2e tests hear through a stand-in (dev builds only): Whisper's model is not downloaded in a test run.
    const standIn = import.meta.env.DEV ? (globalThis as { __cobbleE2EHear?: (script: string) => string }).__cobbleE2EHear : undefined;
    let heard: string;
    if (standIn) heard = standIn(script);
    else {
      const [{ transcribeAudioBlob }, { wordsOfCues }] = await Promise.all([import("../services/source-transcripts/transcribe"), import("./dictation")]);
      const outcome = await transcribeAudioBlob(blob, { name: "your read-through", id: `radio-${lineId}-${Date.now().toString(36)}` });
      heard = wordsOfCues(outcome.cues);
    }
    const share = heardShare(script, heard);
    return { heard, share, different: share < SAME_ENOUGH };
  } catch {
    // No speech engine could run: the recording still sets the length; nothing is claimed about the words.
    return null;
  }
}

/**
 * The person's mic, for one line at a time. getUserMedia is called inside start(), which only a press of the record
 * button calls; the tracks stop as soon as the line is recorded.
 */
export class LineRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];

  static supported(): boolean {
    return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";
  }

  get recording(): boolean {
    return this.recorder?.state === "recording";
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];
    const recorder = new MediaRecorder(this.stream);
    recorder.ondataavailable = (event) => { if (event.data.size) this.chunks.push(event.data); };
    this.recorder = recorder;
    recorder.start();
  }

  stop(): Promise<Blob> {
    const recorder = this.recorder;
    return new Promise((resolve) => {
      const done = () => {
        this.release();
        resolve(new Blob(this.chunks, { type: recorder?.mimeType || "audio/webm" }));
      };
      if (!recorder || recorder.state !== "recording") return done();
      recorder.onstop = done;
      recorder.stop();
    });
  }

  release(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.recorder?.state === "recording") this.recorder.stop();
    this.recorder = null;
  }
}
