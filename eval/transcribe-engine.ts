/**
 * Every clip of the transcription test set through the companion's speech engine directly (no editor), for its
 * speed and accuracy alone.   cd packages/agent-bridge && node node_modules/tsx/dist/cli.mjs ../../eval/transcribe-engine.ts
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SpeechEngine } from "../packages/agent-bridge/src/speech-engine";
// @ts-ignore plain JS
import { scoreClip } from "./transcribe-score.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const clips = fileURLToPath(new URL("./runs/p8/clips/", import.meta.url));
const truth = JSON.parse(readFileSync(`${clips}truth.json`, "utf8"));
const engine = new SpeechEngine({ root });
const out: Record<string, unknown> = {};
for (const name of Object.keys(truth).sort((a, b) => truth[a].seconds - truth[b].seconds)) {
  const t0 = Date.now();
  let pcm: Buffer;
  try {
    pcm = execFileSync("ffmpeg", ["-v", "error", "-i", `${clips}${name}`, "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { maxBuffer: 1 << 30 });
  } catch (error) {
    out[name] = { status: "error", error: "no audio stream" };
    console.log(`${name}: no audio`);
    continue;
  }
  const decode = (Date.now() - t0) / 1000;
  try {
    const result = await engine.transcribe(pcm);
    const score = scoreClip(truth[name], result.words);
    out[name] = { status: "ready", decode, seconds: result.seconds, score };
    console.log(`${name}: ${result.seconds.toFixed(1)}s (+${decode.toFixed(1)}s decode) wer=${score.wer} start=${score.medianStartError}/${score.worstStartError}`);
  } catch (error) {
    out[name] = { status: "error", error: (error as Error).message };
    console.log(`${name}: error ${(error as Error).message}`);
  }
}
writeFileSync(fileURLToPath(new URL("./runs/p8/results-engine.json", import.meta.url)), JSON.stringify(out, null, 2));
