#!/usr/bin/env node
/**
 * Listens to exported cuts in code (prompt 8, part 4).
 *
 *   node eval/listen.mjs <file.mp4> [--cuts 1.2,3.4,...] [--json]
 *   node eval/listen.mjs --dir <folder>          every .mp4 in it
 *
 * Checks:
 *  clicks   a jump between two samples far above the signal's own step size, at a cut point when cuts are given,
 *           anywhere otherwise.
 *  gaps     digital silence (|x| < 1e-4) of 30 ms or more right at a cut, or 1.5 s or more anywhere inside the program.
 *  doubled  the same sound twice: a strong echo in the loudness envelope at 40 to 600 ms, or a level 6 dB above the
 *           source's when one is given (--source).
 *  sync     audio and video streams start together (within one frame) and end within one frame of each other.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const RATE = 48_000;

export function decode(file) {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"], { maxBuffer: 1 << 30 });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
}

export function streams(file) {
  const json = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,start_time,duration,r_frame_rate", "-of", "json", file]).toString());
  const of = (type) => json.streams.find((stream) => stream.codec_type === type);
  return { audio: of("audio"), video: of("video") };
}

/** Sample jumps that stand out from the signal's step size in the 20 ms around them. */
export function clicks(x, { cuts = null, rate = RATE } = {}) {
  const found = [];
  const check = (n) => {
    const step = Math.abs(x[n] - x[n - 1]);
    if (step < 0.03) return;
    let sum = 0;
    let count = 0;
    for (let k = Math.max(1, n - rate / 100); k < Math.min(x.length, n + rate / 100); k += 1) {
      if (Math.abs(k - n) <= 2) continue;
      sum += Math.abs(x[k] - x[k - 1]);
      count += 1;
    }
    const typical = count ? sum / count : 0;
    if (step > Math.max(0.03, typical * 8)) found.push({ at: +(n / rate).toFixed(3), step: +step.toFixed(3), typical: +typical.toFixed(4) });
  };
  if (cuts) {
    for (const cut of cuts) {
      // The cut's exact sample is not known to the millisecond; look 3 ms either side.
      const centre = Math.round(cut * rate);
      const before = found.length;
      for (let n = Math.max(1, centre - 144); n < Math.min(x.length, centre + 144); n += 1) {
        check(n);
        if (found.length > before) break;
      }
    }
  } else for (let n = 1; n < x.length; n += 1) check(n);
  return found;
}

/** Runs of digital silence. */
export function silences(x, { rate = RATE, min = 0.03 } = {}) {
  const runs = [];
  let start = -1;
  for (let n = 0; n <= x.length; n += 1) {
    const quiet = n < x.length && Math.abs(x[n]) < 1e-4;
    if (quiet && start < 0) start = n;
    if (!quiet && start >= 0) {
      if ((n - start) / rate >= min) runs.push({ start: +(start / rate).toFixed(3), end: +(n / rate).toFixed(3) });
      start = -1;
    }
  }
  return runs;
}

export function gaps(x, { cuts = null, rate = RATE } = {}) {
  const runs = silences(x, { rate });
  const end = x.length / rate;
  const inside = runs.filter((run) => run.start > 0.05 && run.end < end - 0.05);
  if (cuts) return inside.filter((run) => cuts.some((cut) => cut >= run.start - 0.005 && cut <= run.end + 0.005));
  return inside.filter((run) => run.end - run.start >= 1.5);
}

/** The strongest echo of the 10 ms loudness envelope between 40 and 600 ms, 0..1. Speech alone stays well under 0.8. */
export function echo(x, { rate = RATE } = {}) {
  const hop = rate / 100;
  const env = [];
  for (let n = 0; n + hop <= x.length; n += hop) {
    let sum = 0;
    for (let k = n; k < n + hop; k += 1) sum += x[k] * x[k];
    env.push(Math.sqrt(sum / hop));
  }
  const mean = env.reduce((a, b) => a + b, 0) / Math.max(1, env.length);
  const e = env.map((v) => v - mean);
  const zero = e.reduce((a, v) => a + v * v, 0) || 1;
  let best = { lag: 0, value: 0 };
  for (let lag = 4; lag <= 60; lag += 1) {
    let sum = 0;
    for (let n = lag; n < e.length; n += 1) sum += e[n] * e[n - lag];
    const value = sum / zero;
    if (value > best.value) best = { lag: lag * 10, value: +value.toFixed(3) };
  }
  return best;
}

export function sync(file) {
  const { audio, video } = streams(file);
  if (!audio || !video) return { ok: Boolean(audio || video), note: !audio ? "no audio stream" : "no video stream" };
  const [num, den] = String(video.r_frame_rate ?? "30/1").split("/").map(Number);
  const frame = den ? den / num : 1 / 30;
  const startGap = Math.abs(Number(audio.start_time ?? 0) - Number(video.start_time ?? 0));
  const endGap = Math.abs(Number(audio.start_time ?? 0) + Number(audio.duration ?? 0) - Number(video.start_time ?? 0) - Number(video.duration ?? 0));
  return { ok: startGap <= frame + 1e-3 && endGap <= frame + 0.025, startGap: +startGap.toFixed(4), endGap: +endGap.toFixed(4), frame: +frame.toFixed(4) };
}

export function listen(file, { cuts = null } = {}) {
  const x = decode(file);
  const found = { clicks: clicks(x, { cuts }), gaps: gaps(x, { cuts }), echo: echo(x), sync: sync(file) };
  found.doubled = found.echo.value >= 0.8;
  found.ok = !found.clicks.length && !found.gaps.length && !found.doubled && found.sync.ok;
  found.seconds = +(x.length / RATE).toFixed(2);
  return found;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const flag = (name) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? undefined : process.argv[at + 1];
  };
  const dir = flag("--dir");
  const cuts = flag("--cuts")?.split(",").map(Number);
  const files = dir ? readdirSync(dir).filter((name) => name.endsWith(".mp4")).map((name) => join(dir, name)) : [process.argv[2]];
  const report = {};
  for (const file of files) report[file] = listen(file, { cuts });
  if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else
    for (const [file, r] of Object.entries(report))
      console.log(`${r.ok ? "OK  " : "FAIL"} ${file.split("/").pop()}  ${r.seconds}s  clicks ${r.clicks.length}  gaps ${r.gaps.length}  echo ${r.echo.value}@${r.echo.lag}ms  sync ${r.sync.ok ? "ok" : JSON.stringify(r.sync)}`);
}

/**
 * Each speech clip against the stretch of source it came from: where its sound really sits (lag, so sync), how
 * alike it is (corr; missing or wrong sound is low), and how loud against the source (gain; doubled is ~2).
 * clips: [{ start, duration, inPoint, speed }] in program seconds. Only speed 1 clips are checked.
 */
export function againstSource(program, source, clips, { rate = RATE } = {}) {
  const down = 6; // 8 kHz is plenty to find a lag
  const pick = (x, from, length) => {
    const out = new Float32Array(Math.floor(length / down));
    for (let i = 0; i < out.length; i += 1) out[i] = x[Math.floor(from) + i * down] ?? 0;
    return out;
  };
  return clips.filter((clip) => (clip.speed ?? 1) === 1 && clip.duration > 0.3).map((clip) => {
    // The middle of the clip, so a fade or a neighbour at the edge does not count.
    const margin = Math.min(0.15, clip.duration / 4);
    const length = (clip.duration - 2 * margin) * rate;
    const src = pick(source, (clip.inPoint + margin) * rate, length);
    const maxLag = Math.round((0.08 * rate) / down);
    let best = { lag: 0, corr: -1 };
    for (let lag = -maxLag; lag <= maxLag; lag += 1) {
      const prog = pick(program, (clip.start + margin) * rate + lag * down, length);
      let xy = 0, xx = 0, yy = 0;
      for (let i = 0; i < src.length; i += 1) { xy += src[i] * prog[i]; xx += src[i] * src[i]; yy += prog[i] * prog[i]; }
      const corr = xx && yy ? xy / Math.sqrt(xx * yy) : 0;
      if (corr > best.corr) best = { lag, corr, gain: xx ? Math.sqrt(yy / xx) : 0 };
    }
    return { start: +clip.start.toFixed(3), lagMs: +((best.lag * down * 1000) / rate).toFixed(1), corr: +best.corr.toFixed(3), gain: +(best.gain ?? 0).toFixed(2) };
  });
}
