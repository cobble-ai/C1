#!/usr/bin/env node
/**
 * Holdout shoot. A different voice, topic, and retake pattern from the tuning
 * shoots. Made before round 1. Do not read its run logs while changing the
 * playbook or the tools.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "/tmp/cobble-holdout-shoot";
mkdirSync(out, { recursive: true });
const voice = "Kathy";

function say(name, script) {
  execFileSync("say", ["-v", voice, "-o", join(out, name), "--data-format=LEI16@16000", script], { stdio: "inherit" });
}

// First full attempt is the keeper. Later attempts are worse.
say("kettle.wav", "The kettle takes about four minutes to boil. [[slnc 1800]] Um, the kettle takes about four minutes to boil. [[slnc 1600]] The kettle takes");
// A false start, a long pause, then the only full attempt.
say("mug.wav", "I warm the [[slnc 2000]] I warm the mug so the tea stays hot.");
// Said once.
say("window.wav", "The window fogs up while the kettle boils.");

execFileSync("ffmpeg", [
  "-y",
  "-i", join(out, "kettle.wav"),
  "-i", join(out, "mug.wav"),
  "-i", join(out, "window.wav"),
  "-filter_complex", "[0:a][1:a][2:a]concat=n=3:v=0:a=1[a]",
  "-map", "[a]",
  join(out, "talking-head.wav"),
], { stdio: "inherit" });

execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=0xc4a574:size=640x360:rate=30:duration=3", "-pix_fmt", "yuv420p", join(out, "broll-kettle.mp4")], { stdio: "inherit" });
execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=0x6b3e26:size=640x360:rate=30:duration=3", "-pix_fmt", "yuv420p", join(out, "broll-mug.mp4")], { stdio: "inherit" });
execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=0xdfe7ea:size=640x360:rate=30:duration=3", "-pix_fmt", "yuv420p", join(out, "broll-window.mp4")], { stdio: "inherit" });

console.log(`Wrote ${out}`);
