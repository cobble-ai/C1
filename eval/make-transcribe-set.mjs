#!/usr/bin/env node
/**
 * The transcription test set (prompt 8, part 1): clips of the kinds founders shoot, from a known script.
 *
 *   node eval/make-transcribe-set.mjs [outDir]     (default eval/runs/p8/clips)
 *
 * Every sentence is spoken by macOS `say` on its own, so its start and end in each clip are known exactly.
 * truth.json holds, per clip, the sentences with their times. Nothing here is committed but this script.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const out = process.argv[2] ?? fileURLToPath(new URL("./runs/p8/clips/", import.meta.url));
const work = join(out, "work");
mkdirSync(work, { recursive: true });

const SCRIPT = [
  "I spent three weeks building a camera that fits in my pocket.",
  "The first version kept overheating after ten minutes.",
  "So I moved the battery to the back and added a copper plate.",
  "Now it records for two hours without getting warm.",
  "The lens is the same one you find in most phones.",
  "What changed is the software that cleans up every frame.",
  "Twenty three people have tested it so far.",
  "Most of them said the sound was the surprise.",
  "The microphone picks up my voice clearly even next to a busy road.",
  "If you want one, the waiting list opens on Friday.",
];

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }).toString();
const duration = (file) => Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).trim());

/** One sentence as 48 kHz mono WAV, with the silence `say` leaves at either end trimmed. */
function sentence(text, voice, index) {
  const raw = join(work, `${voice}-${index}.aiff`);
  const wav = join(work, `${voice}-${index}.wav`);
  if (!existsSync(wav)) {
    run("say", ["-v", voice, "-o", raw, text]);
    run("ffmpeg", ["-y", "-v", "error", "-i", raw, "-af",
      "silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse",
      "-ar", "48000", "-ac", "1", wav]);
  }
  return { wav, seconds: duration(wav) };
}

/** Speech track: `lead` seconds of silence, then the sentences with `gap` seconds between, `loops` times over. */
function speech(name, { voice = "Samantha", lead = 0.4, gap = 0.7, loops = 1, sentences = SCRIPT } = {}) {
  const parts = [];
  const truth = [];
  let at = lead;
  const silence = (seconds) => {
    const file = join(work, `silence-${seconds.toFixed(2)}.wav`);
    if (!existsSync(file)) run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", String(seconds), file]);
    parts.push(file);
  };
  silence(lead);
  for (let loop = 0; loop < loops; loop += 1) {
    sentences.forEach((text, index) => {
      const s = sentence(text, voice, index);
      parts.push(s.wav);
      truth.push({ text, start: +at.toFixed(3), end: +(at + s.seconds).toFixed(3) });
      at += s.seconds;
      silence(gap);
      at += gap;
    });
  }
  const list = join(work, `${name}.txt`);
  writeFileSync(list, parts.map((file) => `file '${file}'`).join("\n"));
  const wav = join(work, `${name}.wav`);
  run("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", wav]);
  return { wav, truth, seconds: duration(wav) };
}

const picture = (w, h, rate, seconds) => ["-f", "lavfi", "-i", `testsrc2=size=${w}x${h}:rate=${rate}:duration=${seconds.toFixed(3)}`];
const clips = {};
function clip(file, sound, make) {
  const target = join(out, file);
  make(target);
  clips[file] = { truth: sound?.truth ?? [], seconds: duration(target) };
  console.log(`${file}  ${clips[file].seconds.toFixed(1)}s`);
}

const base = speech("base");
const longer = speech("five-min", { gap: 1.4, loops: 7 });
const thirty = speech("thirty-min", { gap: 1.2, loops: 44 });
const quiet = speech("silent-start", { lead: 42 });
const british = speech("british", { voice: "Daniel" });

// iPhone portrait HEVC .mov, tagged hvc1 the way Photos exports it, with AAC sound.
clip("iphone-hevc.mov", base, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(1080, 1920, 30, base.seconds), "-i", base.wav,
  "-c:v", "hevc_videotoolbox", "-b:v", "6M", "-tag:v", "hvc1", "-c:a", "aac", "-ac", "2", "-shortest",
  "-metadata", "com.apple.quicktime.make=Apple", "-metadata", "com.apple.quicktime.model=iPhone 15", t]));
// iPhone H.264 .mov, landscape.
clip("iphone-h264.mov", base, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(1920, 1080, 30, base.seconds), "-i", base.wav,
  "-c:v", "h264_videotoolbox", "-b:v", "6M", "-c:a", "aac", "-ac", "2", "-shortest", t]));
// Screen recording: Retina size, 60 fps, voice-over.
clip("screen-recording.mov", british, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(2880, 1800, 60, british.seconds), "-i", british.wav,
  "-c:v", "h264_videotoolbox", "-b:v", "8M", "-c:a", "aac", "-shortest", t]));
// 30 minutes.
clip("thirty-minutes.mp4", thirty, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(640, 360, 24, thirty.seconds), "-i", thirty.wav,
  "-c:v", "h264_videotoolbox", "-b:v", "500k", "-c:a", "aac", "-shortest", t]));
// Five minutes, for the speed target.
clip("five-minutes.mp4", longer, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(1280, 720, 30, longer.seconds), "-i", longer.wav,
  "-c:v", "h264_videotoolbox", "-b:v", "2M", "-c:a", "aac", "-shortest", t]));
// No audio track at all.
clip("no-audio.mp4", null, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(1080, 1920, 30, 12), "-c:v", "h264_videotoolbox", "-an", t]));
// Music under the voice: a chord pad and a beat about 10 dB under the speech.
clip("music-under.mp4", base, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(1080, 1920, 30, base.seconds), "-i", base.wav,
  "-f", "lavfi", "-i", `aevalsrc='0.10*sin(2*PI*220*t)+0.08*sin(2*PI*277.2*t)+0.08*sin(2*PI*329.6*t)+0.12*sin(2*PI*55*t)*exp(-8*mod(t,0.5))':s=48000:d=${base.seconds}`,
  "-filter_complex", "[1:a]volume=1.0[v];[2:a]volume=0.9[m];[v][m]amix=inputs=2:duration=first:normalize=0[a]",
  "-map", "0:v", "-map", "[a]", "-c:v", "h264_videotoolbox", "-b:v", "4M", "-c:a", "aac", "-shortest", t]));
// Portrait H.264 MP4 (what most phone apps share).
clip("portrait.mp4", base, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(1080, 1920, 30, base.seconds), "-i", base.wav,
  "-c:v", "h264_videotoolbox", "-b:v", "4M", "-c:a", "aac", "-shortest", t]));
// Variable frame rate: frames dropped unevenly, time stamps kept.
clip("variable-frame-rate.mp4", base, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(1280, 720, 60, base.seconds), "-i", base.wav,
  "-vf", "select='not(mod(n\\,3))+lt(mod(t\\,2)\\,0.5)'", "-fps_mode", "vfr", "-c:v", "libx264", "-preset", "veryfast",
  "-c:a", "aac", "-shortest", t]));
// 42 seconds of silence before the first word.
clip("silent-start.mp4", quiet, (t) => run("ffmpeg", ["-y", "-v", "error", ...picture(1280, 720, 30, quiet.seconds), "-i", quiet.wav,
  "-c:v", "h264_videotoolbox", "-b:v", "2M", "-c:a", "aac", "-shortest", t]));
// Sound only, as a voice memo.
clip("voice-memo.m4a", base, (t) => run("ffmpeg", ["-y", "-v", "error", "-i", base.wav, "-c:a", "aac", "-b:a", "96k", t]));

writeFileSync(join(out, "truth.json"), JSON.stringify(clips, null, 2));
console.log(`\n${Object.keys(clips).length} clips in ${out}`);
