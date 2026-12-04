import { execFileSync } from "node:child_process";

const known = new Map<string, string[]>();

/**
 * The flags that keep every selected frame and its timestamp, for this ffmpeg.
 * ffmpeg 5.1 added `-fps_mode passthrough` and deprecated `-vsync 0`; ffmpeg 9
 * no longer accepts `-vsync`. Older builds only know `-vsync`. The answer is
 * read from the binary's own help, once per binary.
 */
export function passthroughFrames(ffmpeg: string): string[] {
  const cached = known.get(ffmpeg);
  if (cached) return cached;
  let help = "";
  try {
    help = execFileSync(ffmpeg, ["-hide_banner", "-h", "long"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 });
  } catch {
    help = "";
  }
  const flags = /^-fps_mode\b/m.test(help) ? ["-fps_mode", "passthrough"] : ["-vsync", "0"];
  known.set(ffmpeg, flags);
  return flags;
}
