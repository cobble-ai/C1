#!/usr/bin/env node
/**
 * A short synthetic shoot: retakes, a restart, long pauses, and two B-roll
 * clips with different pictures. Audio is the macOS `say` voice. Pictures are
 * local ffmpeg test sources. Nothing is uploaded.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "/tmp/cobble-test-shoot";
mkdirSync(out, { recursive: true });

const lines = [
  "the camera has a very bright screen that you can read outside",
  "the battery lasts for about nine hours of normal recording",
  "the microphone picks up my voice clearly even next to a busy road",
];

lines.forEach((line, index) => {
  const opening = line.split(" ").slice(0, 4).join(" ");
  const sentence = `${line[0].toUpperCase()}${line.slice(1)}.`;
  const script = `${opening} [[slnc 400]] Um, [[slnc 1600]] ${sentence} [[slnc 2200]] ${sentence} [[slnc 800]]`;
  execFileSync("say", ["-o", join(out, `line-${index + 1}.wav`), "--data-format=LEI16@16000", script], { stdio: "inherit" });
});

execFileSync("ffmpeg", [
  "-y",
  "-i", join(out, "line-1.wav"),
  "-i", join(out, "line-2.wav"),
  "-i", join(out, "line-3.wav"),
  "-filter_complex", "[0:a][1:a][2:a]concat=n=3:v=0:a=1[a]",
  "-map", "[a]",
  join(out, "talking-head.wav"),
], { stdio: "inherit" });

execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=4", "-pix_fmt", "yuv420p", join(out, "broll-test-pattern.mp4")], { stdio: "inherit" });
execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=0x1d4e89:size=640x360:rate=30:duration=4", "-pix_fmt", "yuv420p", join(out, "broll-blue-street.mp4")], { stdio: "inherit" });

console.log(`Wrote ${out}`);
