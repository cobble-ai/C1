#!/usr/bin/env node
/**
 * Makes the sample shoot that ships with Cobble (apps/web/public/sample): the
 * words, order and pauses of the `retakes` eval shoot, with a voice and
 * pictures that may be given away. The eval's own voice is macOS `say`, whose
 * licence does not allow that. The voice is SpeechT5 (MIT); the pictures are
 * drawn here. See LICENSES.md. Run once; the results are committed.
 *
 *   node eval/make-sample.mjs <work dir>
 */
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const work = process.argv[2];
if (!work) throw new Error("Pass a work directory.");
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const out = join(web, "public/sample");
mkdirSync(work, { recursive: true });
mkdirSync(out, { recursive: true });
const require = createRequire(join(web, "package.json"));
const { chromium } = require("@playwright/test");

const lines = [
  "the camera has a very bright screen that you can read outside",
  "the battery lasts for about nine hours of normal recording",
  "the microphone picks up my voice clearly even next to a busy road",
];
const pieces = lines.flatMap((line) => {
  const sentence = `${line[0].toUpperCase()}${line.slice(1)}.`;
  return [{ text: `${line.split(" ").slice(0, 4).join(" ")},` }, { gap: 0.4 }, { text: "Um," }, { gap: 1.6 }, { text: sentence }, { gap: 2.2 }, { text: sentence }, { gap: 0.8 }];
});

const RATE = 16_000;
const wav = join(work, "voice.wav");
const { pipeline, env } = require("@huggingface/transformers");
env.cacheDir = join(work, "cache");
const tts = await pipeline("text-to-speech", "Xenova/speecht5_tts", { dtype: "fp32" });
const speaker = "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/speaker_embeddings.bin";
const said = new Map();
const chunks = [];
for (const piece of pieces) {
  if (piece.gap) { chunks.push(new Float32Array(Math.round(piece.gap * RATE))); continue; }
  if (!said.has(piece.text)) {
    const { audio } = await tts(piece.text, { speaker_embeddings: speaker });
    // Trim the model's own silence, so the pauses are the ones written above.
    let first = audio.findIndex((value) => Math.abs(value) > 0.012);
    let last = audio.length - 1;
    while (last > 0 && Math.abs(audio[last]) < 0.012) last -= 1;
    first = Math.max(0, first - 800);
    said.set(piece.text, audio.slice(first, Math.min(audio.length, last + 1600)));
  }
  chunks.push(said.get(piece.text));
}
const audio = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
let at = 0;
for (const chunk of chunks) { audio.set(chunk, at); at += chunk.length; }
const peak = audio.reduce((max, value) => Math.max(max, Math.abs(value)), 0.01);
const pcm = Buffer.alloc(audio.length * 2);
audio.forEach((value, index) => pcm.writeInt16LE(Math.round((value / peak) * 0.85 * 32767), index * 2));
const header = Buffer.alloc(44);
header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
writeFileSync(wav, Buffer.concat([header, pcm]));

const FPS = 30;
const levels = Array.from({ length: Math.ceil((audio.length / RATE) * FPS) }, (_, frame) => {
  const start = Math.floor((frame / FPS) * RATE);
  let sum = 0;
  for (let i = start; i < start + 800 && i < audio.length; i += 1) sum += (audio[i] / peak) ** 2;
  return Math.min(1, Math.sqrt(sum / 800) * 4);
});

const page = await (await chromium.launch({ channel: "chrome" })).newPage();
await page.setContent("<canvas width=720 height=1280></canvas>");
await page.addScriptTag({ content: readFileSync(new URL("./sample-scenes.js", import.meta.url), "utf8") });
async function film(scene, frames, file, sound) {
  const args = ["-y", "-v", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-"];
  if (sound) args.push("-i", sound, "-c:a", "aac", "-b:a", "96k", "-ar", "48000");
  args.push("-c:v", "libx264", "-preset", "slow", "-crf", "24", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(out, file));
  const ffmpeg = spawn("ffmpeg", args, { stdio: ["pipe", "inherit", "inherit"] });
  for (let frame = 0; frame < frames.length; frame += 15) {
    const urls = await page.evaluate(([name, first, part, fps]) => part.map((level, i) => window.drawScene(name, (first + i) / fps, level)), [scene, frame, frames.slice(frame, frame + 15), FPS]);
    for (const url of urls) if (!ffmpeg.stdin.write(Buffer.from(url.split(",")[1], "base64"))) await once(ffmpeg.stdin, "drain");
  }
  ffmpeg.stdin.end();
  const [code] = await once(ffmpeg, "exit");
  if (code) throw new Error(`ffmpeg ${code}`);
}
await film("speaker", levels, "talking-head.mp4", wav);
for (const scene of ["screen", "battery", "street"]) await film(scene, Array(4 * FPS).fill(0), `broll-${scene}.mp4`);
await page.context().browser().close();
console.log(execFileSync("ls", ["-la", out]).toString());
