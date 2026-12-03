#!/usr/bin/env node
/**
 * Builds the four eval shoots piece by piece, so the scorer knows where every
 * attempt and every pause sits in talking-head.wav. The words, voices and
 * pauses follow scripts/make-test-shoot.mjs and scripts/make-holdout-shoot.mjs
 * and the answer keys in eval/shoots/. The keys are not changed here.
 *
 *   node eval/make-shoots.mjs <out dir>
 *
 * Writes <out>/<shoot>/talking-head.wav, the B-roll files the key names, and
 * <out>/<shoot>/manifest.json: [{ kind: "speech"|"silence", line, attempt, text, start, end }].
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("Pass an output directory.");

function seconds(file) {
  return Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
}

function build(id, voice, pieces, broll) {
  const out = join(root, id);
  const parts = join(out, "parts");
  mkdirSync(parts, { recursive: true });
  const files = [];
  const manifest = [];
  let at = 0;
  pieces.forEach((piece, index) => {
    const file = join(parts, `${String(index).padStart(2, "0")}.wav`);
    if (piece.silence) {
      execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", String(piece.silence / 1000), "-c:a", "pcm_s16le", file]);
    } else {
      const args = ["-o", file, "--data-format=LEI16@16000", piece.text];
      if (voice) args.unshift("-v", voice);
      execFileSync("say", args);
    }
    const length = seconds(file);
    manifest.push(piece.silence
      ? { kind: "silence", start: at, end: at + length }
      : { kind: "speech", line: piece.line, attempt: piece.attempt, text: piece.text, start: at, end: at + length });
    at += length;
    files.push(file);
  });
  const list = join(parts, "list.txt");
  writeFileSync(list, files.map((file) => `file '${file}'`).join("\n"));
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c:a", "pcm_s16le", join(out, "talking-head.wav")]);
  for (const [file, colour] of broll) {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${colour}:size=640x360:rate=30:duration=3`, "-pix_fmt", "yuv420p", join(out, file)]);
  }
  writeFileSync(join(out, "manifest.json"), JSON.stringify({ id, duration: at, pieces: manifest }, null, 2));
  console.log(`${id}: ${at.toFixed(2)}s`);
}

const s = (line, attempt, text) => ({ line, attempt, text });
const gap = (ms) => ({ silence: ms });

// retakes: same words and pauses as scripts/make-test-shoot.mjs. Default voice.
const retakeLines = [
  ["screen", "the camera has a very bright screen that you can read outside"],
  ["battery", "the battery lasts for about nine hours of normal recording"],
  ["mic", "the microphone picks up my voice clearly even next to a busy road"],
];
build("retakes", undefined, retakeLines.flatMap(([id, line]) => {
  const sentence = `${line[0].toUpperCase()}${line.slice(1)}.`;
  return [
    s(id, `${id}-false-start`, line.split(" ").slice(0, 4).join(" ")), gap(400),
    s(id, `${id}-um`, "Um,"), gap(1600),
    s(id, `${id}-1`, sentence), gap(2200),
    s(id, `${id}-2`, sentence), gap(800),
  ];
}), [["broll-blue-street.mp4", "0x2050a0"], ["broll-test-pattern.mp4", "0x808080"]]);

// kettle (holdout): same words, voice and pauses as scripts/make-holdout-shoot.mjs.
build("kettle", "Kathy", [
  s("kettle", "kettle-1", "The kettle takes about four minutes to boil."), gap(1800),
  s("kettle", "kettle-2", "Um, the kettle takes about four minutes to boil."), gap(1600),
  s("kettle", "kettle-3", "The kettle takes"),
  s("mug", "mug-false-start", "I warm the"), gap(2000),
  s("mug", "mug-2", "I warm the mug so the tea stays hot."),
  s("window", "window-only", "The window fogs up while the kettle boils."),
], [["broll-kettle.mp4", "0xc4a574"], ["broll-mug.mp4", "0x6b3e26"], ["broll-window.mp4", "0xdfe7ea"]]);

// scripted-desk: the key's script. desk-2 and screen-2 are keepers; stand-1 is
// the keeper because the second stand attempt stops early.
build("scripted-desk", "Daniel", [
  s("desk", "desk-1", "The desk is too small for, uh, for two monitors."), gap(1200),
  s("desk", "desk-2", "The desk is too small for two monitors."), gap(600),
  gap(1800),
  s("stand", "stand-1", "A laptop stand fixed the neck pain."), gap(1400),
  s("stand", "stand-2", "A laptop stand fixed the"), gap(700),
  s("screen", "screen-1", "I film the screen, not my, I film the screen."), gap(1300),
  s("screen", "screen-2", "I film the screen, not my face, for this line."),
], [["desk-wide.mp4", "0x705030"], ["desk-stand.mp4", "0x9090a0"], ["desk-screen.mp4", "0x203040"]]);

// unscripted-walk: no script. Last full attempt is the keeper; door said once.
build("unscripted-walk", "Fred", [
  gap(300),
  s("street", "street-1", "So this street is where I walk every morning, it's about two"), gap(1700),
  s("street", "street-last", "This street is where I walk every morning. It takes about twenty minutes."), gap(1900),
  s("coffee", "coffee-1", "I stop for coffee at the same place, um, the same"), gap(1500),
  s("coffee", "coffee-last", "I stop for coffee at the same place every day."), gap(500),
  s("door", "door-only", "And this is the door to the office."),
], [["walk-crossing.mp4", "0x406040"], ["walk-cafe.mp4", "0x8a5a3a"], ["walk-door.mp4", "0x3a3a5a"]]);

// Keep the shoot dir self-describing for the driver.
for (const id of ["retakes", "kettle", "scripted-desk", "unscripted-walk"]) {
  const key = JSON.parse(readFileSync(new URL(`./shoots/${id}.json`, import.meta.url), "utf8"));
  const manifest = JSON.parse(readFileSync(join(root, id, "manifest.json"), "utf8"));
  for (const line of key.lines) {
    if (!manifest.pieces.some((piece) => piece.attempt === line.keeper)) throw new Error(`${id}: no piece for keeper ${line.keeper}`);
  }
}
