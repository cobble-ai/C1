/**
 * Prompt 25, part 1c: the sound of the cut, measured in code from rendered PCM. Pure: the web app renders the mix, the
 * voice alone and the music alone (the export's own mixdown), and these functions turn the samples into numbers and
 * the numbers into findings. An agent may explain the numbers; it never makes them up.
 */
import { LoudnessMeter } from "../audio/loudness/loudness-meter";
import { momentText, round1, type Finding } from "./review-types";

/**
 * One default target (reference/p25-decisions.md has the sources and what could not be verified).
 * -14 LUFS is where YouTube's playback was measured to turn louder videos down to, without turning quieter ones up.
 * Instagram says it levels sessions but gives no number; nothing official was found for TikTok.
 */
export const SOUND_TARGET = {
  lufs: -14,
  /** Within this of the target is fine, LU. */
  tolerance: 2,
  /** Peaks stay under this, dBTP. */
  truePeak: -1,
  /** Two neighbouring clips further apart than this sound like a jump, LU. */
  jump: 4,
  /** The voice should be at least this much louder than music under it, LU. */
  musicUnder: 10,
  /** What "Lower the music" aims for, LU. */
  musicFix: 15,
  /** A pause in speech longer than this is a finding, seconds. */
  silence: 0.7,
  /** What "Trim this silence" leaves, seconds. */
  silenceKeep: 0.3,
  /** The room's noise should be at least this far under the voice, dB. */
  noiseUnder: 20,
} as const;

const FRAME = 0.02;
const db = (linear: number) => (linear > 0 ? 20 * Math.log10(linear) : -120);

export interface Span {
  readonly start: number;
  readonly end: number;
}

/** Mean level of each 20 ms, dBFS, all channels together. */
export function levels(channels: readonly ArrayLike<number>[], sampleRate: number): Float32Array {
  const frame = Math.max(1, Math.round(sampleRate * FRAME));
  const length = channels[0]?.length ?? 0;
  const out = new Float32Array(Math.floor(length / frame));
  for (let f = 0; f < out.length; f += 1) {
    let sum = 0;
    for (const data of channels) for (let i = f * frame; i < (f + 1) * frame; i += 1) sum += data[i] * data[i];
    out[f] = Math.max(-120, db(Math.sqrt(sum / (frame * channels.length))));
  }
  return out;
}

const slice = (channels: readonly Float32Array[], sampleRate: number, span: Span) =>
  channels.map((data) => data.subarray(Math.max(0, Math.round(span.start * sampleRate)), Math.max(0, Math.round(span.end * sampleRate))));

/** Loudness (BS.1770-4, gated) and true peak of a stretch. -Infinity when it is silent or under 0.4 s. */
export function loudnessOfSpan(channels: readonly Float32Array[], sampleRate: number, span?: Span): { lufs: number; truePeak: number } {
  const part = span ? slice(channels, sampleRate, span) : [...channels];
  const meter = new LoudnessMeter(sampleRate, part.length || 1);
  if (part[0]?.length) meter.process(part);
  return { lufs: meter.integrated(), truePeak: meter.truePeak() };
}

/** A flattened top: this many samples in a row at the ceiling. */
const FLAT_SAMPLES = 3;
/** Share of a stretch's samples that sit at the ceiling when it is clipped. A clean voice limited to full scale only touches it (under 1%). */
const FLAT_SHARE = 0.02;
/** Just under full scale, so a clipped recording that went through a lossy codec still counts. */
const CEILING = 0.97;

/**
 * Stretches where the signal hits the ceiling and stays there. One loud peak is not clipping: it takes `minRuns` flat
 * tops within half a second of each other. `ceiling` 1 finds what the export itself would cut off.
 */
export function clippedSpans(channels: readonly ArrayLike<number>[], sampleRate: number, options: { ceiling?: number; minRuns?: number; minShare?: number } = {}): Array<Span & { flatTops: number }> {
  const ceiling = options.ceiling ?? CEILING;
  const minRuns = options.minRuns ?? 6;
  const minShare = options.minShare ?? FLAT_SHARE;
  const tops: Array<{ at: number; samples: number }> = [];
  for (const data of channels) {
    let run = 0;
    for (let i = 0; i <= data.length; i += 1) {
      if (i < data.length && Math.abs(data[i]) >= ceiling) run += 1;
      else {
        if (run >= FLAT_SAMPLES) tops.push({ at: (i - run) / sampleRate, samples: run });
        run = 0;
      }
    }
  }
  tops.sort((a, b) => a.at - b.at);
  const out: Array<{ start: number; end: number; flatTops: number; samples: number }> = [];
  for (const { at, samples } of tops) {
    const last = out[out.length - 1];
    if (last && at - last.end <= 0.5) {
      last.end = at;
      last.flatTops += 1;
      last.samples += samples;
    } else out.push({ start: at, end: at, flatTops: 1, samples });
  }
  return out
    .filter((span) => span.flatTops >= minRuns && span.samples >= minShare * Math.max(1, (span.end - span.start) * sampleRate) * channels.length)
    .map(({ start, end, flatTops }) => ({ start, end, flatTops }));
}

/**
 * Pauses in the voice: quiet stretches longer than `min` with speech on both sides (`inside`), and the quiet before
 * the first sound (`lead`). `words` keeps a softly spoken word from counting as silence.
 */
export function speechGaps(voice: Float32Array, options: { min?: number; words?: readonly Span[] } = {}): { inside: Span[]; lead: number; speechDb: number; noiseDb: number | null } {
  const min = options.min ?? SOUND_TARGET.silence;
  const sorted = Float32Array.from(voice).sort();
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? -120;
  const loud = at(0.95);
  if (!voice.length || loud < -60) return { inside: [], lead: 0, speechDb: -120, noiseDb: null };
  // The room's own level, from the quiet moments that were recorded: digital silence says nothing about the room.
  const recorded = sorted.filter((value) => value > -90);
  const room = recorded[Math.floor(0.1 * recorded.length)];
  const threshold = Math.max(loud - 35, Math.min(room + 10, loud - 12));
  const on: Span[] = [];
  for (let f = 0; f < voice.length; f += 1) {
    if (voice[f] < threshold) continue;
    const last = on[on.length - 1] as { start: number; end: number } | undefined;
    if (last && f * FRAME - last.end < 0.12) last.end = (f + 1) * FRAME;
    else on.push({ start: f * FRAME, end: (f + 1) * FRAME });
  }
  // A click of under 60 ms inside a pause does not end the pause.
  const sounds = on.filter((span) => span.end - span.start >= 0.06);
  const spoken = (gap: Span) => (options.words ?? []).some((word) => word.start >= gap.start + 0.1 && word.end <= gap.end - 0.1 && word.end - word.start > 0.05);
  const inside: Span[] = [];
  const quiet: number[] = [];
  for (let i = 1; i < sounds.length; i += 1) {
    const gap = { start: sounds[i - 1].end, end: sounds[i].start };
    for (let f = Math.ceil((gap.start + 0.06) / FRAME); f < Math.floor((gap.end - 0.06) / FRAME); f += 1) quiet.push(voice[f]);
    if (gap.end - gap.start > min && !spoken(gap)) inside.push(gap);
  }
  quiet.sort((a, b) => a - b);
  return { inside, lead: sounds[0]?.start ?? 0, speechDb: loud, noiseDb: quiet.length >= 5 ? quiet[Math.floor(quiet.length / 2)] : null };
}

export type SoundRole = "voice" | "music" | "other";

export interface SoundClip extends Span {
  readonly id: string;
  readonly role: SoundRole;
  /** The file it plays and from where in it, and the plan line it speaks: with them a finding keeps its id when the clip is cut in two. */
  readonly media?: string;
  readonly from?: number;
  readonly key?: string;
}

export interface SoundInput {
  readonly sampleRate: number;
  readonly seconds: number;
  readonly clips: readonly SoundClip[];
  /** Everything, as the export mixes it. */
  readonly mix: readonly Float32Array[];
  readonly voice: readonly Float32Array[];
  /** The music alone, dips under the voice included. Absent when there is none. */
  readonly music?: readonly Float32Array[];
  /** Other sound (a B-roll clip's own). Absent when there is none. */
  readonly other?: readonly Float32Array[];
  /** The voice and other clips at the volume they were recorded at, their effects kept: where a recording clipped. */
  readonly recorded?: readonly Float32Array[];
  readonly words?: readonly Span[];
  /** Spans left empty on purpose ("Still to film"). */
  readonly held?: readonly Span[];
}

export interface ClipSound extends SoundClip {
  /** null when the clip is silent or too short to measure. */
  readonly lufs: number | null;
  readonly truePeak: number | null;
}

export interface SoundReport {
  readonly seconds: number;
  readonly lufs: number | null;
  readonly truePeak: number | null;
  /** `source`: the recording itself is clipped. `mix`: the cut's own volume pushes it over. */
  readonly clipping: ReadonlyArray<Span & { readonly flatTops: number; readonly clipIds: readonly string[]; readonly source: boolean; readonly truePeak: number }>;
  readonly clips: readonly ClipSound[];
  /** The voice's middle loudness: half of its clips are louder. */
  readonly voiceLufs: number | null;
  readonly music: ReadonlyArray<{ readonly clipId: string; readonly at: number; readonly end: number; readonly voiceLufs: number; readonly musicLufs: number; readonly voiceOver: number }>;
  readonly silences: readonly Span[];
  /** Seconds before the first word. */
  readonly lead: number;
  /** How far the gaps' noise sits under the voice, dB, and its own level, dBFS. Null when there is no gap to hear it in. */
  readonly noise: { readonly dbfs: number; readonly under: number } | null;
}

/** A clip's name in a finding's id: the line it speaks when it has one (a clip cut in two still speaks it). */
const clipKey = (clips: readonly SoundClip[], id: string): string => clips.find((item) => item.id === id)?.key ?? id;

const finite = (value: number): number | null => (Number.isFinite(value) ? round1(value) : null);
const overlap = (a: Span, b: Span) => Math.min(a.end, b.end) - Math.max(a.start, b.start);
const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};

export function measureSound(input: SoundInput): SoundReport {
  const { sampleRate, seconds } = input;
  const whole = loudnessOfSpan(input.mix, sampleRate);
  const stem = (role: SoundRole) => (role === "voice" ? input.voice : role === "music" ? input.music : input.other);
  const clips = [...input.clips].sort((a, b) => a.start - b.start).map((clip): ClipSound => {
    const pcm = stem(clip.role);
    const measured = pcm ? loudnessOfSpan(pcm, sampleRate, clip) : { lufs: -Infinity, truePeak: -Infinity };
    return { ...clip, lufs: finite(measured.lufs), truePeak: finite(measured.truePeak) };
  });
  const voices = clips.filter((clip) => clip.role === "voice" && clip.lufs !== null);

  // Clipping: what was recorded flat, then what the cut's own volumes push over full scale.
  const clipping: Array<SoundReport["clipping"][number]> = [];
  const add = (span: Span & { flatTops: number }, source: boolean) => {
    if (clipping.some((other) => overlap(other, span) > -0.1)) return;
    const reach = { start: Math.max(0, span.start - 0.02), end: Math.min(seconds, span.end + 0.02) };
    const under = clips.filter((clip) => (source ? clip.role !== "music" : true) && overlap(clip, reach) > 0);
    clipping.push({ start: span.start, end: span.end, flatTops: span.flatTops, clipIds: under.map((clip) => clip.id), source, truePeak: round1(loudnessOfSpan(input.mix, sampleRate, reach).truePeak) });
  };
  if (input.recorded) for (const span of clippedSpans(input.recorded, sampleRate)) add(span, true);
  for (const span of clippedSpans(input.mix, sampleRate, { ceiling: 1, minRuns: 2, minShare: 0 })) add(span, false);
  clipping.sort((a, b) => a.start - b.start);

  const gaps = speechGaps(levels(input.voice, sampleRate), { words: input.words });
  const silences = gaps.inside.filter((gap) => !(input.held ?? []).some((held) => overlap(held, gap) > 0.05));

  // Voice against music, where both play: the stretches of speech each music clip runs under.
  const music = !input.music ? [] : clips.filter((clip) => clip.role === "music" && clip.lufs !== null).flatMap((clip) => {
    let worst: SoundReport["music"][number] | undefined;
    for (const voice of voices) {
      const span = { start: Math.max(clip.start, voice.start), end: Math.min(clip.end, voice.end) };
      if (span.end - span.start < 0.5) continue;
      const v = loudnessOfSpan(input.voice, sampleRate, span).lufs;
      const m = loudnessOfSpan(input.music!, sampleRate, span).lufs;
      if (!Number.isFinite(v) || !Number.isFinite(m)) continue;
      if (!worst || v - m < worst.voiceOver) worst = { clipId: clip.id, at: span.start, end: span.end, voiceLufs: round1(v), musicLufs: round1(m), voiceOver: round1(v - m) };
    }
    return worst ? [worst] : [];
  });

  return {
    seconds,
    lufs: finite(whole.lufs),
    truePeak: finite(whole.truePeak),
    clipping,
    clips,
    voiceLufs: voices.length ? median(voices.map((clip) => clip.lufs!)) : null,
    music,
    silences,
    lead: round1(gaps.lead),
    noise: gaps.noiseDb === null ? null : { dbfs: round1(gaps.noiseDb), under: round1(gaps.speechDb - gaps.noiseDb) },
  };
}

export type SoundTarget = { readonly [K in keyof typeof SOUND_TARGET]: number };

/** What in the numbers is worth a look, worst kinds first by time. Every number said is one that was measured. */
export function soundFindings(report: SoundReport, target: SoundTarget = SOUND_TARGET): Finding[] {
  const out: Finding[] = [];
  const voices = report.clips.filter((clip) => clip.role === "voice" && clip.lufs !== null);
  const level = report.voiceLufs;

  if (report.lufs !== null && Math.abs(report.lufs - target.lufs) > target.tolerance && voices.length) {
    const quiet = report.lufs < target.lufs;
    const off = round1(Math.abs(report.lufs - target.lufs));
    out.push({
      id: "sound:level", lens: "sound", kind: quiet ? "too-quiet" : "too-loud", at: voices[0].start,
      text: quiet ? `The whole video is quiet (${off} dB under the target).` : `The whole video is loud (${off} dB over the target).`,
      detail: `Measured ${report.lufs} LUFS. The target is ${target.lufs} LUFS, plus or minus ${target.tolerance}.`,
      number: { value: report.lufs, unit: "LUFS", target: target.lufs },
      params: { off, lufs: report.lufs, target: target.lufs, tolerance: target.tolerance },
      fix: { kind: "even-out", clipIds: voices.map((clip) => clip.id), toLufs: target.lufs },
    });
  }

  // A jump between two neighbours belongs to the one further from the rest of the voice, so one odd clip is one finding.
  const flagged = new Set<string>();
  for (let i = 1; i < voices.length && level !== null; i += 1) {
    const [before, after] = [voices[i - 1], voices[i]];
    if (Math.abs(after.lufs! - before.lufs!) <= target.jump) continue;
    const odd = Math.abs(after.lufs! - level) >= Math.abs(before.lufs! - level) ? after : before;
    if (flagged.has(odd.id)) continue;
    flagged.add(odd.id);
    const other = odd === after ? before : after;
    const diff = round1(Math.abs(odd.lufs! - other.lufs!));
    const quieter = odd.lufs! < other.lufs!;
    const size = diff >= 8 ? "much " : "";
    const side = odd === after ? "before" : "after";
    const near = voices.filter((clip) => !flagged.has(clip.id));
    out.push({
      id: `sound:jump:${clipKey(report.clips, odd.id)}`, lens: "sound", kind: "jump", at: odd.start, end: odd.end,
      text: `The clip at ${momentText(odd.start)} is ${size}${quieter ? "quieter" : "louder"} than the one ${side} it (${diff} dB).`,
      detail: `This clip measures ${odd.lufs} LUFS; the one ${side} it ${other.lufs} LUFS.`,
      number: { value: diff, unit: "dB", target: 0 },
      params: { at: momentText(odd.start), diff, direction: quieter ? "quieter" : "louder", size: size.trim(), side, lufs: odd.lufs!, other: other.lufs! },
      fix: { kind: "even-out", clipIds: [odd.id], toLufs: near.length ? median(near.map((clip) => clip.lufs!)) : other.lufs! },
    });
  }

  const byClip = new Map<string, SoundReport["clipping"][number][]>();
  for (const span of report.clipping) {
    const key = [...new Set(span.clipIds.map((id) => clipKey(report.clips, id)))].join("+") || "mix";
    byClip.set(key, [...(byClip.get(key) ?? []), span]);
  }
  for (const [key, spans] of byClip) {
    const first = spans[0];
    const peak = Math.max(...spans.map((span) => span.truePeak));
    const source = spans.some((span) => span.source);
    out.push({
      id: `sound:clipping:${key}`, lens: "sound", kind: source ? "clipping-recorded" : "clipping", at: first.start, end: spans[spans.length - 1].end,
      text: source ? `The sound at ${momentText(first.start)} was recorded too loud and crackles.` : `The sound at ${momentText(first.start)} is too loud and crackles.`,
      detail: `Peaks reach ${peak} dBTP and are cut flat ${spans.reduce((sum, span) => sum + span.flatTops, 0)} times. They should stay under ${target.truePeak} dBTP.${source ? " It was already like this in the recording, so the fix softens it; it can't bring back what was lost." : ""}`,
      number: { value: peak, unit: "dBTP", target: target.truePeak },
      params: { at: momentText(first.start), peak, times: spans.reduce((sum, span) => sum + span.flatTops, 0), target: target.truePeak },
      ...(first.clipIds.length ? { fix: { kind: "stop-clipping", clipIds: [...new Set(spans.flatMap((span) => span.clipIds))] } } : {}),
    });
  }

  for (const place of report.music) {
    if (place.voiceOver >= target.musicUnder) continue;
    out.push({
      id: `sound:music:${clipKey(report.clips, place.clipId)}`, lens: "sound", kind: "music", at: place.at, end: place.end,
      text: place.voiceOver <= 0 ? `The music at ${momentText(place.at)} is as loud as your voice, or louder.` : `The music at ${momentText(place.at)} is close to the volume of your voice (${place.voiceOver} dB under it).`,
      detail: `Voice ${place.voiceLufs} LUFS, music ${place.musicLufs} LUFS. The voice should be at least ${target.musicUnder} dB louder.`,
      number: { value: place.voiceOver, unit: "dB", target: target.musicFix },
      params: { at: momentText(place.at), under: place.voiceOver, voice: place.voiceLufs, music: place.musicLufs, target: target.musicUnder },
      fix: { kind: "lower-music", clipId: place.clipId, byDb: round1(target.musicFix - place.voiceOver) },
    });
  }

  if (report.lead > target.silence) {
    out.push({
      id: "sound:lead", lens: "sound", kind: "lead", at: 0, end: report.lead,
      text: `Nothing is said for the first ${report.lead} seconds.`,
      detail: `The first word starts at ${report.lead} s.`,
      number: { value: report.lead, unit: "s", target: 0.1 },
      params: { seconds: report.lead },
      fix: { kind: "trim", start: 0, end: Math.max(0, report.lead - 0.1) },
    });
  }
  for (const gap of report.silences) {
    const length = round1(gap.end - gap.start);
    const clip = [...report.clips].reverse().find((item) => item.role === "voice" && item.start <= gap.start + 0.01);
    out.push({
      id: `sound:silence:${clip ? clip.media ?? clip.id : "cut"}:${Math.round(gap.start - (clip?.start ?? 0) + (clip?.from ?? 0))}`, lens: "sound", kind: "silence", at: gap.start, end: gap.end,
      text: `There is a silence of ${length} seconds at ${momentText(gap.start)}.`,
      detail: `From ${round1(gap.start)} s to ${round1(gap.end)} s. Pauses in speech over ${target.silence} s are listed.`,
      number: { value: length, unit: "s", target: target.silenceKeep },
      params: { at: momentText(gap.start), seconds: length, limit: target.silence },
      fix: { kind: "trim", start: gap.start + target.silenceKeep / 2, end: gap.end - target.silenceKeep / 2 },
    });
  }

  if (report.noise && report.noise.under < target.noiseUnder && voices.length) {
    out.push({
      id: "sound:noise", lens: "sound", kind: "noise", at: voices[0].start,
      text: `There is a noticeable noise behind the voice (${report.noise.under} dB under it).`,
      detail: `Between words the noise measures ${report.noise.dbfs} dBFS. It should sit at least ${target.noiseUnder} dB under the voice.`,
      number: { value: report.noise.under, unit: "dB", target: target.noiseUnder },
      params: { under: report.noise.under, dbfs: report.noise.dbfs, target: target.noiseUnder },
      fix: { kind: "ask", request: "Reduce the background noise behind the voice, gently, and check the voice still sounds natural." },
    });
  }
  // Two pieces of one line with the same trouble are one finding.
  return out.filter((finding, i) => out.findIndex((other) => other.id === finding.id) === i).sort((a, b) => a.at - b.at);
}

/**
 * The same number as the finding's, from a measurement taken after its fix. null when it can't be read from one (a
 * trimmed silence is counted from the video's length).
 */
export function soundNumber(finding: Finding, report: SoundReport): number | null {
  const lufsOf = (id: string) => report.clips.find((clip) => clip.id === id)?.lufs ?? null;
  const fix = finding.fix;
  switch (finding.kind) {
    case "too-quiet":
    case "too-loud":
      return report.lufs;
    case "jump": {
      const now = fix?.kind === "even-out" ? lufsOf(fix.clipIds[0]) : null;
      const voices = report.clips.filter((clip) => clip.role === "voice" && clip.lufs !== null);
      const at = voices.findIndex((clip) => fix?.kind === "even-out" && clip.id === fix.clipIds[0]);
      const other = voices[at + (finding.params?.side === "before" ? -1 : 1)]?.lufs ?? null;
      return now === null || other === null ? null : round1(Math.abs(now - other));
    }
    case "clipping":
    case "clipping-recorded": {
      const peaks = fix?.kind === "stop-clipping" ? report.clips.filter((clip) => fix.clipIds.includes(clip.id)).flatMap((clip) => (clip.truePeak === null ? [] : [clip.truePeak])) : [];
      return peaks.length ? Math.max(...peaks) : null;
    }
    case "music": {
      const under = report.music.filter((place) => fix?.kind === "lower-music" && place.clipId === fix.clipId).map((place) => place.voiceOver);
      return under.length ? Math.min(...under) : null;
    }
    default:
      return null;
  }
}
