/**
 * Transcribes the talking clips of a generated shoot with the on-device speech engine (whisper.cpp, the companion's),
 * so the plan matcher can be scored on a real transcript as well as on the manifest's words.
 *
 *   cd packages/agent-bridge && node node_modules/tsx/dist/cli.mjs ../../eval/plan-whisper.ts <shoot dir> [file ...]
 *
 * Reads <shoot dir>/manifest.json (make-plan-shoot.mjs), or transcribes the files named. Writes
 * <shoot dir>/transcripts.whisper.json: { <file>: [{ text, start, end }] }. COBBLE_WHISPER_CLI and COBBLE_MODEL_DIR
 * point at an engine and model elsewhere (the main checkout's .cobble/). Generated audio only; never real footage.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SpeechEngine } from "../packages/agent-bridge/src/speech-engine";

const dir = resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Pass a shoot directory.");
const named = process.argv.slice(3);
const manifestPath = join(dir, "manifest.json");
const files = named.length
  ? named
  : Object.entries((JSON.parse(readFileSync(manifestPath, "utf8")) as { clips: Record<string, { kind: string }> }).clips)
      .filter(([, clip]) => clip.kind === "talking")
      .map(([file]) => file);
const engine = new SpeechEngine({ root: fileURLToPath(new URL("..", import.meta.url)) });
const out: Record<string, Array<{ text: string; start: number; end: number }>> = {};
const target = join(dir, "transcripts.whisper.json");
if (existsSync(target)) Object.assign(out, JSON.parse(readFileSync(target, "utf8")));
for (const file of files) {
  const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", join(dir, file), "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { maxBuffer: 1 << 30 });
  const result = await engine.transcribe(pcm);
  out[file] = result.words.map((w) => ({ text: w.text, start: w.start, end: w.end }));
  console.log(`${file}: ${out[file].length} words`);
}
writeFileSync(target, JSON.stringify(out, null, 2));
