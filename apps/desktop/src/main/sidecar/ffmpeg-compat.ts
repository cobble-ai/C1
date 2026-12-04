import { spawnSync } from "node:child_process";

const inputQueue = new Map<string, boolean>();

/**
 * Whether this ffmpeg accepts `-thread_queue_size` as an input option. Up to
 * ffmpeg 8 it sized the demuxer queue of the next `-i`; ffmpeg 9 keeps it as an
 * output (muxer) option only and refuses it before an input ("Error parsing
 * options for input file"). Probed once per binary by running it.
 */
export function acceptsInputThreadQueue(ffmpeg: string): boolean {
  const known = inputQueue.get(ffmpeg);
  if (known !== undefined) return known;
  const probe = spawnSync(ffmpeg, ["-v", "error", "-thread_queue_size", "8", "-f", "lavfi", "-i", "nullsrc=s=16x16:d=0.04", "-frames:v", "1", "-f", "null", "-"], { stdio: "ignore", timeout: 10_000 });
  const ok = probe.status === 0;
  inputQueue.set(ffmpeg, ok);
  return ok;
}

/**
 * The same arguments, fitted to this ffmpeg: an input `-thread_queue_size`
 * (one that comes before an `-i`) is dropped when the binary refuses it. The
 * builders keep writing it, so older ffmpeg keeps the larger queue.
 */
export function fitArgs(ffmpeg: string, args: string[]): string[] {
  if (!args.includes("-thread_queue_size") || acceptsInputThreadQueue(ffmpeg)) return args;
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "-thread_queue_size" && args.slice(i + 2).includes("-i")) {
      i += 1;
      continue;
    }
    out.push(args[i]);
  }
  return out;
}
