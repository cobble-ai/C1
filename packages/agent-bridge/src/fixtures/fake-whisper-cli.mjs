#!/usr/bin/env node
// A stand-in for whisper-cli in tests. FAKE_WHISPER_MODE: ok | slow | crash | nojson.
// FAKE_WHISPER_LOG, if set, gets one JSON line per run: the args, the pid, and whether the wav existed.
import { appendFileSync, copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const mode = process.env.FAKE_WHISPER_MODE ?? "ok";
if (process.env.FAKE_WHISPER_LOG) {
  appendFileSync(process.env.FAKE_WHISPER_LOG, `${JSON.stringify({ args, pid: process.pid, wav: existsSync(after("-f")), at: Date.now() })}\n`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
for (const percent of [5, 40, 80]) {
  process.stderr.write(`whisper_print_progress_callback: progress = ${percent}%\n`);
  await wait(mode === "slow" ? 400 : 20);
}
if (mode === "slow") await wait(30_000);
if (mode === "crash") {
  process.stderr.write("error: failed to allocate buffer\n");
  process.exit(3);
}
process.stderr.write("whisper_print_progress_callback: progress = 100%\n");
// One transcript per -of, as whisper-cli writes one per input file.
if (mode !== "nojson") {
  args.forEach((arg, i) => {
    if (arg === "-of") copyFileSync(join(dirname(fileURLToPath(import.meta.url)), "whisper-ten-seconds.json"), `${args[i + 1]}.json`);
  });
}
