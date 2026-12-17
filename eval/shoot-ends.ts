/**
 * Where the engine says each spoken attempt ends, against where its speech really ends (the shoot's manifest).
 * A late end leaves silence in a cut that keeps to it (prompt 8: 0.6 s late on scripted-desk).
 *   cd packages/agent-bridge && node node_modules/tsx/dist/cli.mjs ../../eval/shoot-ends.ts <shoots dir>
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { SpeechEngine } from "../packages/agent-bridge/src/speech-engine";

const root = fileURLToPath(new URL("..", import.meta.url));
const shoots = process.argv[2];
const engine = new SpeechEngine({ root });
const all: number[] = [];
for (const id of ["retakes", "scripted-desk", "unscripted-walk", "kettle"]) {
  const manifest = JSON.parse(readFileSync(join(shoots, id, "manifest.json"), "utf8"));
  const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", join(shoots, id, "talking-head.wav"), "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
  const { words } = await engine.transcribe(pcm);
  const late: string[] = [];
  for (const piece of manifest.pieces.filter((p: { kind: string }) => p.kind === "speech")) {
    const inside = words.filter((w) => w.start >= piece.start - 0.2 && w.start < piece.end);
    const last = inside[inside.length - 1];
    if (!last) continue;
    const error = last.end - piece.end;
    all.push(error);
    late.push(error.toFixed(2));
  }
  console.log(`${id}: end error per attempt (s, + is late): ${late.join(" ")}`);
}
all.sort((a, b) => a - b);
console.log(`median ${all[Math.floor(all.length / 2)].toFixed(2)} s, worst late ${all[all.length - 1].toFixed(2)} s, worst early ${all[0].toFixed(2)} s`);
