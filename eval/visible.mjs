/**
 * Scores what a person would see and hear: the exported MP4 files themselves,
 * not the editor's state. For each file:
 *
 *   length    the file's duration against its version's timeline (±0.15 s)
 *   order     which line plays where, by matching the loudness envelope of
 *             each recorded attempt (from the shoot's talking-head.wav)
 *             against the file's audio
 *   takes     which attempt of each line is in the file (attempts that sound
 *             the same count as the same)
 *   pauses    silences in the file's audio: between lines, and inside a line
 *             (a missed pause is 0.6 s or more inside one line; shorter ones
 *             are breaths)
 *   captions  each caption's words read by OCR (tesseract) from the frame at
 *             the caption's middle; visible when half its words are read
 *   overlays  each motion overlay or title in the current version, read by
 *             OCR at three quarters of its time (the counting number must show
 *             its target digits); custom code with no text is not counted
 *
 * Uses ffmpeg, ffprobe and tesseract from PATH. Nothing goes on the network.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const RATE = 8000;
const HOP = 80; // 10 ms
const PAUSE = 0.6;
const BREATH = 0.12;

function pcm(file, start, end) {
  const range = start === undefined ? [] : ["-ss", String(start), "-t", String(Math.max(0.05, end - start))];
  const raw = execFileSync("ffmpeg", ["-v", "error", ...range, "-i", file, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-"], { maxBuffer: 1 << 30 });
  return new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 2));
}

/** Loudness per 10 ms, in dB. */
function envelope(samples) {
  const out = new Float32Array(Math.floor(samples.length / HOP));
  for (let i = 0; i < out.length; i += 1) {
    let sum = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j += 1) sum += (samples[j] / 32768) ** 2;
    out[i] = 10 * Math.log10(sum / HOP + 1e-9);
  }
  return out;
}

/** Best normalised correlation of `needle` inside `hay`, and where. */
function locate(hay, needle) {
  const m = needle.length;
  if (m < 20 || hay.length < m) return { score: -1, at: -1 };
  let mean = 0;
  for (const v of needle) mean += v;
  mean /= m;
  let norm = 0;
  const centred = new Float32Array(m);
  for (let i = 0; i < m; i += 1) { centred[i] = needle[i] - mean; norm += centred[i] ** 2; }
  norm = Math.sqrt(norm) || 1;
  let best = { score: -1, at: -1 };
  for (let at = 0; at + m <= hay.length; at += 1) {
    let hm = 0;
    for (let i = 0; i < m; i += 1) hm += hay[at + i];
    hm /= m;
    let dot = 0;
    let hn = 0;
    for (let i = 0; i < m; i += 1) {
      const h = hay[at + i] - hm;
      dot += h * centred[i];
      hn += h * h;
    }
    const score = dot / ((Math.sqrt(hn) || 1) * norm);
    if (score > best.score) best = { score, at };
  }
  return best;
}

function silentRuns(env, from = 0, to = env.length) {
  let peak = -120;
  for (const v of env) peak = Math.max(peak, v);
  const floor = peak - 35;
  const runs = [];
  let start = -1;
  for (let i = from; i <= to; i += 1) {
    const quiet = i < to && env[i] < floor;
    if (quiet && start < 0) start = i;
    if (!quiet && start >= 0) {
      runs.push({ start: start / 100, end: i / 100 });
      start = -1;
    }
  }
  return runs;
}

const words = (text) => String(text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

function ocr(file, time, work, tag, band) {
  const png = join(work, `${tag}.png`);
  // A band (0 to 1 down the frame) reads one region as a single line: a lone number is missed on a full frame.
  const crop = band ? `crop=iw/2:ih*${(band[1] - band[0]).toFixed(3)}:0:ih*${band[0].toFixed(3)},` : "";
  // White text with a dark shadow: keep the near-white pixels as black ink on white paper.
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(Math.max(0, time)), "-i", file, "-frames:v", "1",
    "-vf", `${crop}scale=1280:-2,format=gray,lut=y='if(gt(val,205),0,255)'`, png]);
  // Sparse text finds captions anywhere; a block read finds a lone large number. Both readings count.
  return (band ? ["7", "6"] : ["11", "6"]).map((psm) => {
    try {
      return execFileSync("tesseract", [png, "stdout", "--psm", psm], { stdio: ["ignore", "pipe", "ignore"] }).toString();
    } catch {
      return "";
    }
  }).join(" ");
}

function duration(file) {
  return Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
}

/** Which version a file is: names end in -v<number>-<slug>.mp4. */
function versionOfFile(name, versions) {
  const match = /-v(\d+)-[^/]*\.mp4$/.exec(name);
  return match ? versions[Number(match[1]) - 1] : undefined;
}

function versionLength(version) {
  return Math.max(0, ...version.clips.map((clip) => clip.start + clip.duration));
}

export function scoreVisible({ files, state, manifest, key, speechFile, work }) {
  mkdirSync(work, { recursive: true });
  const source = envelope(pcm(speechFile));
  const sameWords = (a, b) => {
    const text = (attempt) => manifest.pieces.filter((piece) => piece.attempt === attempt && piece.text).map((piece) => piece.text)[0] ?? "";
    return a === b || (text(a) !== "" && words(text(a)).join(" ") === words(text(b)).join(" "));
  };

  /**
   * What the version's timeline says plays at each moment: each kept voice part of
   * talking-head.wav, at its timeline time. Clips at another speed are not checked.
   */
  function planned(version) {
    const clips = (version?.clips ?? state.clips).filter((clip) => clip.media === "talking-head.wav" && (clip.speed || 1) === 1);
    const out = [];
    for (const clip of clips) {
      for (const piece of manifest.pieces) {
        if (piece.kind !== "speech") continue;
        const a = Math.max(clip.inPoint, piece.start);
        const b = Math.min(clip.inPoint + clip.duration, piece.end);
        if (b - a < 0.25) continue;
        out.push({ line: piece.line, attempt: piece.attempt, source: a, at: clip.start + (a - clip.inPoint), seconds: b - a });
      }
    }
    return out.sort((x, y) => x.at - y.at);
  }

  /** Whether the file plays this source audio at this time (best of ±50 ms). */
  function plays(env, part) {
    const from = Math.round(part.source * 100);
    const needle = source.subarray(from, from + Math.round(part.seconds * 100));
    const at = Math.round(part.at * 100);
    const window = env.subarray(Math.max(0, at - 5), Math.min(env.length, at + needle.length + 5));
    return locate(window, needle).score >= 0.8;
  }
  const results = [];
  for (const file of files) {
    const version = versionOfFile(file.name, state.versions);
    const out = { name: file.name, version: version?.id ?? null };
    const seconds = duration(file.path);
    const expected = version ? versionLength(version) : state.duration;
    out.length = { file: Number(seconds.toFixed(2)), expected: Number(expected.toFixed(2)), pass: Math.abs(seconds - expected) <= 0.15 };

    // Order and takes, by ear: the planned voice must be audible in the file where the timeline puts it.
    const env = envelope(pcm(file.path));
    const plan = planned(version);
    const confirmed = new Map();
    for (const part of plan) {
      const entry = confirmed.get(part.attempt) ?? { line: part.line, attempt: part.attempt, planned: 0, heard: 0, at: part.at, end: part.at };
      entry.planned += part.seconds;
      if (plays(env, part)) entry.heard += part.seconds;
      entry.at = Math.min(entry.at, part.at);
      entry.end = Math.max(entry.end, part.at + part.seconds);
      confirmed.set(part.attempt, entry);
    }
    const audible = [...confirmed.values()].filter((entry) => entry.heard / entry.planned >= 0.7);
    // One attempt per line: the one with the most voice in the file.
    const byLine = new Map();
    for (const entry of audible.sort((x, y) => y.heard - x.heard)) if (!byLine.has(entry.line)) byLine.set(entry.line, entry);
    const placed = [...byLine.values()].sort((x, y) => x.at - y.at);
    const isMain = !version || state.versions.findIndex((item) => item.id === version.id) === 0;
    out.order = { heard: placed.map((entry) => entry.line), judged: isMain, pass: JSON.stringify(placed.map((entry) => entry.line)) === JSON.stringify(key.order) };
    const takes = key.lines.map((line) => {
      const entry = byLine.get(line.id);
      return { line: line.id, heard: entry?.attempt ?? "none", share: entry ? Number((entry.heard / entry.planned).toFixed(2)) : 0, keeper: line.keeper, pass: !!entry && sameWords(entry.attempt, line.keeper) };
    });
    out.takes = { lines: takes, score: takes.filter((take) => take.pass).length / Math.max(1, takes.length) };
    out.plannedVoiceHeard = Number((plan.filter((part) => plays(env, part)).reduce((sum, part) => sum + part.seconds, 0) / Math.max(0.01, plan.reduce((sum, part) => sum + part.seconds, 0))).toFixed(2));

    // Pauses, by ear: between consecutive lines, and inside each line.
    const between = [];
    for (let i = 1; i < placed.length; i += 1) between.push(Number(Math.max(0, placed[i].at - placed[i - 1].end).toFixed(2)));
    const inside = { missed: [], breaths: 0 };
    for (const hit of placed) {
      for (const run of silentRuns(env, Math.round(hit.at * 100), Math.round(hit.end * 100))) {
        const length = run.end - run.start;
        if (length >= PAUSE) inside.missed.push({ line: hit.line, at: run.start, seconds: Number(length.toFixed(2)) });
        else if (length >= BREATH) inside.breaths += 1;
      }
    }
    out.pauses = { betweenLines: between, longBetween: between.filter((gap) => gap >= PAUSE).length, inside };

    // Captions, by eye.
    const cues = version?.captions ?? state.captions;
    const read = cues.map((cue, index) => {
      const mid = (cue.start + cue.end) / 2;
      const seen = new Set(words(ocr(file.path, mid, work, `${file.name}-cue-${index}`)));
      const want = words(cue.text);
      const hits = want.filter((word) => seen.has(word)).length;
      return { text: cue.text, at: Number(mid.toFixed(2)), read: hits, of: want.length, pass: want.length > 0 && hits / want.length >= 0.5 };
    });
    out.captions = { visible: read.filter((cue) => cue.pass).length, total: read.length, missing: read.filter((cue) => !cue.pass).slice(0, 8) };

    // Motion overlays and titles, by eye, only in the version that was in front (the state holds its overlays).
    if (!version || version.id === state.currentVersion) {
      const checks = [];
      for (const overlay of state.overlays) {
        const expect = overlay.template === "counting-number"
          ? [String(overlay.params?.to ?? "")].filter(Boolean)
          : words([overlay.params?.text, overlay.params?.name, overlay.params?.label, ...(Array.isArray(overlay.params?.items) ? overlay.params.items : []), overlay.text].filter(Boolean).join(" "));
        if (!expect.length) continue;
        const at = overlay.start + (overlay.end - overlay.start) * 0.75;
        let seen = words(ocr(file.path, at, work, `${file.name}-overlay-${checks.length}`)).join(" ");
        if (overlay.template === "counting-number") {
          // The template draws the number at y (default 0.2) with its baseline there; read that band too.
          const y = Number(overlay.params?.y ?? 0.2);
          seen += " " + words(ocr(file.path, at, work, `${file.name}-overlay-${checks.length}-band`, [Math.max(0, y - 0.16), Math.min(1, y + 0.03)])).join(" ");
        }
        const hits = expect.filter((word) => seen.includes(word)).length;
        checks.push({ kind: overlay.template ?? "title", at: Number(at.toFixed(2)), want: expect.join(" "), pass: hits / expect.length >= 0.5 });
      }
      out.overlays = { visible: checks.filter((check) => check.pass).length, total: checks.length, checks };
    }
    results.push(out);
  }

  const mean = (list) => (list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null);
  const round = (value) => (value === null ? null : Number(value.toFixed(2)));
  const withCaptions = results.filter((file) => file.captions.total > 0);
  const withOverlays = results.filter((file) => file.overlays && file.overlays.total > 0);
  const summary = {
    files: results.length,
    length: round(mean(results.map((file) => (file.length.pass ? 1 : 0)))),
    order: round(mean(results.filter((file) => file.order.judged).map((file) => (file.order.pass ? 1 : 0)))),
    takes: round(mean(results.map((file) => file.takes.score))),
    captions: round(mean(withCaptions.map((file) => file.captions.visible / file.captions.total))),
    overlays: round(mean(withOverlays.map((file) => file.overlays.visible / file.overlays.total))),
    missedPausesInside: results.reduce((sum, file) => sum + file.pauses.inside.missed.length, 0),
    longPausesBetween: results.reduce((sum, file) => sum + file.pauses.longBetween, 0),
  };
  const scored = [summary.length, summary.order, summary.takes, summary.captions, summary.overlays].filter((value) => value !== null);
  summary.total = scored.length ? round(mean(scored)) : null;
  return { summary, files: results };
}
