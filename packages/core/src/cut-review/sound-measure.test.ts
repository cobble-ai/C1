/**
 * Prompt 25: the sound measurements against known signals. Tolerances: loudness and jumps 0.2 dB, true peak 0.3 dB,
 * silences 0.05 s, clipping start 0.05 s.
 */
import { describe, expect, it } from "vitest";
import { processChannels } from "../audio/repair/repair-dsp";
import { clippedSpans, loudnessOfSpan, measureSound, soundFindings, SOUND_TARGET, type SoundInput } from "./sound-measure";

const SR = 48000;
const amp = (db: number) => 10 ** (db / 20);
/** A 997 Hz sine in both channels: at a peak of X dBFS its loudness is X LUFS (BS.1770's own reference). */
const tone = (seconds: number, db: number, hz = 997) => Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => amp(db) * Math.sin((2 * Math.PI * hz * i) / SR));
const silence = (seconds: number) => new Float32Array(Math.round(seconds * SR));
const join = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const stereo = (mono: Float32Array) => [mono, mono];
const cut = (mono: Float32Array, clips: SoundInput["clips"], extra: Partial<SoundInput> = {}): SoundInput => ({ sampleRate: SR, seconds: mono.length / SR, clips, mix: stereo(mono), voice: stereo(mono), recorded: stereo(mono), ...extra });

describe("sound against known signals", () => {
  it("loudness: -14, -20 and -23 LUFS tones within 0.2 dB", () => {
    for (const level of [-14, -20, -23]) expect(Math.abs(loudnessOfSpan(stereo(tone(4, level)), SR).lufs - level)).toBeLessThan(0.2);
  });

  it("true peak: a peak between samples is found, within 0.3 dB", () => {
    // A quarter of the sample rate at 45 degrees: every sample reads 3 dB under the real peak.
    const data = Float32Array.from({ length: SR }, (_, i) => amp(-6) * Math.sin((Math.PI / 2) * i + Math.PI / 4));
    expect(Math.max(...data.subarray(0, 100))).toBeLessThan(amp(-8.9));
    expect(Math.abs(loudnessOfSpan(stereo(data), SR).truePeak - -6)).toBeLessThan(0.3);
  });

  it("clipping: finds a clipped second where it is, and not a loud clean tone or one stray peak", () => {
    const flat = tone(1, 6, 200).map((x) => Math.max(-1, Math.min(1, x)));
    const mono = join(tone(2, -14), flat, tone(2, -14));
    const found = clippedSpans(stereo(mono), SR);
    expect(found).toHaveLength(1);
    expect(Math.abs(found[0].start - 2)).toBeLessThan(0.05);
    expect(Math.abs(found[0].end - 3)).toBeLessThan(0.05);
    expect(clippedSpans(stereo(tone(3, -1)), SR)).toEqual([]);
    const stray = tone(3, -14);
    stray.fill(1, SR, SR + 5);
    expect(clippedSpans(stereo(stray), SR)).toEqual([]);
    // A clean voice limited to full scale touches the ceiling often, but does not sit on it.
    const limited = tone(3, -14);
    for (let i = 0; i < 60; i += 1) limited.fill(0.98, i * 2400, i * 2400 + 5);
    expect(clippedSpans(stereo(limited), SR)).toEqual([]);
  });

  it("a 2 s silence is measured within 0.05 s, and trimming what the fix says leaves the target pause", () => {
    const mono = join(tone(3, -14), silence(2), tone(3, -14));
    const report = measureSound(cut(mono, [{ id: "a", role: "voice", start: 0, end: 8 }]));
    expect(report.silences).toHaveLength(1);
    expect(Math.abs(report.silences[0].start - 3)).toBeLessThan(0.05);
    expect(Math.abs(report.silences[0].end - 5)).toBeLessThan(0.05);
    const finding = soundFindings(report).find((f) => f.kind === "silence")!;
    expect(finding.text).toBe("There is a silence of 2 seconds at 0:03.");
    const fix = finding.fix as { start: number; end: number };
    const after = join(mono.subarray(0, Math.round(fix.start * SR)), mono.subarray(Math.round(fix.end * SR)));
    const again = measureSound(cut(after, [{ id: "a", role: "voice", start: 0, end: after.length / SR }]));
    expect(again.silences).toEqual([]);
    expect(Math.abs((mono.length - after.length) / SR - (2 - SOUND_TARGET.silenceKeep))).toBeLessThan(0.05);
  });

  it("short pauses, softly spoken words and held places are not silences", () => {
    const soft = join(tone(2, -14), silence(0.6), tone(2, -14), silence(0.5), tone(0.05, -50), silence(0.5), tone(2, -14));
    const clips = [{ id: "a", role: "voice" as const, start: 0, end: soft.length / SR }];
    const words = [{ start: 5, end: 5.3 }];
    expect(measureSound(cut(soft, clips, { words })).silences).toEqual([]);
    const gap = join(tone(2, -14), silence(2), tone(2, -14));
    expect(measureSound(cut(gap, [{ id: "a", role: "voice", start: 0, end: 6 }], { held: [{ start: 2, end: 4 }] })).silences).toEqual([]);
  });

  it("one clip 9 dB quieter is one finding, on that clip, and the fix brings it level", () => {
    const clips = [0, 3, 6, 9].map((start, i) => ({ id: `c${i}`, role: "voice" as const, start, end: start + 3 }));
    const build = (gains: number[]) => join(...gains.map((g) => tone(3, g)));
    const findings = soundFindings(measureSound(cut(build([-14, -14, -23, -14]), clips)));
    const jumps = findings.filter((f) => f.kind === "jump");
    expect(jumps).toHaveLength(1);
    expect(jumps[0]).toMatchObject({ id: "sound:jump:c2", at: 6, text: "The clip at 0:06 is much quieter than the one before it (9 dB)." });
    expect(Math.abs(jumps[0].number!.value - 9)).toBeLessThanOrEqual(0.2);
    const to = (jumps[0].fix as { toLufs: number }).toLufs;
    expect(Math.abs(to - -14)).toBeLessThan(0.2);
    expect(soundFindings(measureSound(cut(build([-14, -14, to, -14]), clips)))).toEqual([]);
  });

  it("a quiet first clip is said against the one after it", () => {
    const clips = [0, 3, 6].map((start, i) => ({ id: `c${i}`, role: "voice" as const, start, end: start + 3 }));
    const jumps = soundFindings(measureSound(cut(join(tone(3, -20), tone(3, -14), tone(3, -14)), clips))).filter((f) => f.kind === "jump");
    expect(jumps.map((f) => f.text)).toEqual(["The clip at 0:00 is quieter than the one after it (6 dB)."]);
  });

  it("the whole video too quiet or too loud, and nothing inside the tolerance", () => {
    const one = (db: number) => soundFindings(measureSound(cut(tone(5, db), [{ id: "a", role: "voice", start: 0, end: 5 }])));
    expect(one(-21)[0]).toMatchObject({ id: "sound:level", kind: "too-quiet", number: { unit: "LUFS", target: -14 } });
    expect(one(-8)[0].kind).toBe("too-loud");
    expect(one(-15.5)).toEqual([]);
  });

  it("music 4 dB under the voice is found, and lowering it by what the fix says reaches the target", () => {
    const voice = tone(6, -14);
    const at = (db: number) => {
      const bed = tone(6, db, 500);
      const mix = voice.map((x, i) => x + bed[i]);
      return measureSound({ sampleRate: SR, seconds: 6, clips: [{ id: "v", role: "voice", start: 0, end: 6 }, { id: "m", role: "music", start: 0, end: 6 }], mix: stereo(mix), voice: stereo(voice), music: stereo(bed) });
    };
    const before = soundFindings(at(-18)).find((f) => f.kind === "music")!;
    expect(before.number!.value).toBeGreaterThan(3);
    const by = (before.fix as { byDb: number }).byDb;
    const after = at(-18 - by);
    expect(Math.abs(after.music[0].voiceOver - SOUND_TARGET.musicFix)).toBeLessThan(0.2);
    expect(soundFindings(after).filter((f) => f.kind === "music")).toEqual([]);
  });

  it("the peak fix brings a clipped stretch under the ceiling", () => {
    const flat = tone(2, 6, 200).map((x) => Math.max(-1, Math.min(1, x)));
    const [left, right] = processChannels("brickwallLimiter", stereo(flat), SR, { ceiling: SOUND_TARGET.truePeak });
    expect(clippedSpans([left, right], SR)).toEqual([]);
    expect(loudnessOfSpan([left, right], SR).truePeak).toBeLessThanOrEqual(SOUND_TARGET.truePeak + 0.05);
  });

  it("noise in the gaps, and a late first word", () => {
    let seed = 1;
    const noise = (seconds: number, db: number) => Float32Array.from({ length: Math.round(seconds * SR) }, () => { seed = (seed * 16807) % 2147483647; return amp(db) * (seed / 1073741823.5 - 1); });
    const part = (seconds: number) => tone(seconds, -14);
    const mono = join(silence(2), part(2), noise(0.6, -28), part(2), noise(0.6, -28), part(2));
    const report = measureSound(cut(mono, [{ id: "a", role: "voice", start: 0, end: mono.length / SR }]));
    expect(Math.abs(report.lead - 2)).toBeLessThan(0.05);
    // White noise at a peak of -28 dBFS is -32.8 dBFS RMS.
    expect(Math.abs(report.noise!.dbfs - -32.8)).toBeLessThan(0.5);
    expect(soundFindings(report).map((f) => f.kind)).toEqual(expect.arrayContaining(["lead", "noise"]));
  });

  it("every finding is inside the video", () => {
    const mono = join(silence(1), tone(2, -14), silence(2), tone(2, -30));
    const report = measureSound(cut(mono, [{ id: "a", role: "voice", start: 0, end: 5 }, { id: "b", role: "voice", start: 5, end: 7 }]));
    for (const f of soundFindings(report)) { expect(f.at).toBeGreaterThanOrEqual(0); expect(f.end ?? f.at).toBeLessThanOrEqual(7.05); }
  });
});
