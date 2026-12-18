#!/usr/bin/env node
/**
 * Builds the plan shoot (prompt 11, part 5) from its answer key, eval/plan-shoot/key.json, the way
 * eval/make-shoots.mjs builds the eval shoots: macOS `say` for each spoken piece, ffmpeg for silence, the picture
 * and the files. The key says what each clip says, piece by piece; this writes where every piece landed.
 *
 *   node eval/make-plan-shoot.mjs [out dir]        (default eval/runs/plan-shoot, gitignored)
 *
 * Writes into <out>:
 *   talk-01.mp4 … talk-05.mp4                      talking clips (a flat colour picture and the voice)
 *   Screen Recording 2026-12-18 habit app.mov      a phone-app-looking screen recording, no sound
 *   coffee-brewing-broll.mp4                       9 s of B-roll, no sound
 *   plan.txt                                       the plan as a Cobble plan block (what a person would paste)
 *   manifest.json                                  { id, clips: { <file>: { kind, duration, pieces: [{ kind, line, attempt, text, start, end }] } } }
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = resolve(process.argv[2] ?? join(here, "runs", "plan-shoot"));
const key = JSON.parse(readFileSync(join(here, "plan-shoot", "key.json"), "utf8"));
mkdirSync(out, { recursive: true });

const ff = (args) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);
function seconds(file) {
  return Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
}

function talking(clip) {
  const parts = join(out, "parts", clip.file.replace(/\W+/g, "_"));
  mkdirSync(parts, { recursive: true });
  const files = [];
  const pieces = [];
  let at = 0;
  clip.pieces.forEach((piece, index) => {
    const file = join(parts, `${String(index).padStart(2, "0")}.wav`);
    if (piece.silence) ff(["-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", String(piece.silence / 1000), "-c:a", "pcm_s16le", file]);
    else execFileSync("say", ["-v", clip.voice, ...(clip.rate ? ["-r", String(clip.rate)] : []), "-o", file, "--data-format=LEI16@16000", piece.text]);
    const length = seconds(file);
    pieces.push(piece.silence
      ? { kind: "silence", start: at, end: at + length }
      : { kind: "speech", line: piece.line ?? null, attempt: piece.attempt, text: piece.text, start: at, end: at + length });
    at += length;
    files.push(file);
  });
  const list = join(parts, "list.txt");
  writeFileSync(list, files.map((file) => `file '${file}'`).join("\n"));
  const wav = join(parts, "voice.wav");
  ff(["-f", "concat", "-safe", "0", "-i", list, "-c:a", "pcm_s16le", wav]);
  ff(["-f", "lavfi", "-i", `color=c=${clip.colour}:s=640x360:r=30`, "-i", wav, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", join(out, clip.file)]);
  return { kind: "talking", duration: seconds(join(out, clip.file)), pieces };
}

/** A phone app: a light page, a blue top bar, three cards (one holding a moving test pattern) and a green button that pulses. */
function screen(clip) {
  const filter = [
    "[0:v]drawbox=x=0:y=0:w=iw:h=140:color=0x2f6fde:t=fill",
    "drawbox=x=40:y=190:w=640:h=220:color=white:t=fill",
    "drawbox=x=40:y=440:w=640:h=420:color=white:t=fill",
    "drawbox=x=40:y=890:w=640:h=160:color=white:t=fill",
    "drawbox=x=80:y=230:w=360:h=36:color=0x1c1c1e:t=fill",
    "drawbox=x=80:y=290:w=520:h=24:color=0xc7c7cc:t=fill",
    "drawbox=x=80:y=930:w=320:h=80:color=0x34c759:t=fill[bg]",
    "[1:v]scale=560:315[pat]",
    "[bg][pat]overlay=x=80:y=490",
  ].join(",").replace(",[1:v]", ";[1:v]").replace(",[bg][pat]", ";[bg][pat]");
  const file = join(out, clip.file);
  ff(["-f", "lavfi", "-i", `color=c=0xf2f2f7:s=720x1280:r=30:d=${clip.seconds}`, "-f", "lavfi", "-i", `testsrc2=s=560x315:r=30:d=${clip.seconds}`, "-filter_complex", filter, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-t", String(clip.seconds), file]);
  return { kind: "screen", duration: seconds(file), pieces: [] };
}

/** B-roll: warm colours drifting, like a slow push on a coffee machine. */
function broll(clip) {
  const file = join(out, clip.file);
  ff([
    "-f", "lavfi", "-i", `color=c=0x6b3e26:s=640x360:r=30:d=${clip.seconds}`,
    "-f", "lavfi", "-i", `color=c=0xd8b48c:s=200x200:r=30:d=${clip.seconds}`,
    "-f", "lavfi", "-i", `color=c=0xf4efe6:s=120x160:r=30:d=${clip.seconds}`,
    "-filter_complex", "[0:v][1:v]overlay=x='100+20*t':y=80[a];[a][2:v]overlay=x=360:y='120+10*t'",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-t", String(clip.seconds), file,
  ]);
  return { kind: "broll", duration: seconds(file), pieces: [] };
}

const clips = {};
for (const clip of key.clips) {
  clips[clip.file] = clip.kind === "talking" ? talking(clip) : clip.kind === "screen" ? screen(clip) : broll(clip);
  console.log(`${clip.file}: ${clips[clip.file].duration.toFixed(2)}s`);
}
rmSync(join(out, "parts"), { recursive: true, force: true });

// The plan as a person would paste it: a Cobble plan block (docs/plan-format.md, packages/core plan-format.ts).
let n = 0;
const rows = key.plan.map((line) => {
  const label = line.role === "hook" ? "HOOK" : line.role === "end" ? "END" : String(++n);
  const words = `"${line.text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return [label, words, line.layout, ...(line.shotNote ? [line.shotNote] : [])].join(" | ");
});
writeFileSync(join(out, "plan.txt"), ["COBBLE PLAN", ...rows, ""].join("\n"));
writeFileSync(join(out, "manifest.json"), JSON.stringify({ id: key.id, clips }, null, 2));

for (const expected of key.expected) {
  if (!expected.keeper) continue;
  const found = Object.values(clips).some((clip) => clip.pieces.some((piece) => piece.attempt === expected.keeper));
  if (!found) throw new Error(`No piece for keeper ${expected.keeper}`);
}
console.log(`Wrote ${out}`);
