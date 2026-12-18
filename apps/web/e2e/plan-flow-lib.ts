import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";

/**
 * Prompt 11, part 10: helpers for the whole flow on the generated plan shoot (eval/make-plan-shoot.mjs and its answer
 * key eval/plan-shoot/key.json). Used by cobble-plan-flow.spec.ts and real-plan-agent.spec.ts.
 */

export const REPO = fileURLToPath(new URL("../../../", import.meta.url));
/** Generated audio and pictures only; eval/runs is gitignored. */
export const SHOOT_DIR = join(REPO, "eval/runs/plan-shoot");

export interface Piece { kind: "speech" | "silence"; text?: string; start: number; end: number; line?: string | null; attempt?: string }
export interface Key {
  plan: Array<{ id: string; role: string; text: string; layout: string; shotNote?: string }>;
  expected: Array<{ line: string; status: string; keeper: string | null; alternate?: string; pictureStatus?: string; picture?: string }>;
  unused: string[];
  clips: Array<{ file: string; kind: string; colour?: string }>;
}
export interface Manifest { clips: Record<string, { kind: string; duration: number; pieces: Piece[] }> }
export interface PlanShoot { dir: string; key: Key; manifest: Manifest; files: string[]; planText: string }

/** The shoot, made once (about a minute with `say` and ffmpeg) and kept under eval/runs. */
export function planShoot(): PlanShoot {
  if (!existsSync(join(SHOOT_DIR, "manifest.json"))) execFileSync("node", [join(REPO, "eval/make-plan-shoot.mjs"), SHOOT_DIR], { stdio: "ignore", timeout: 300_000 });
  const key = JSON.parse(readFileSync(join(REPO, "eval/plan-shoot/key.json"), "utf8")) as Key;
  return {
    dir: SHOOT_DIR,
    key,
    manifest: JSON.parse(readFileSync(join(SHOOT_DIR, "manifest.json"), "utf8")) as Manifest,
    files: key.clips.map((clip) => join(SHOOT_DIR, clip.file)),
    planText: readFileSync(join(SHOOT_DIR, "plan.txt"), "utf8"),
  };
}

/** One cue per spoken piece, its words spread over the piece by their length (what the eval has always used). */
export function cuesOf(pieces: Piece[]) {
  return pieces.filter((p) => p.kind === "speech").map((piece, i) => {
    const tokens = piece.text!.split(/\s+/).filter(Boolean);
    const weights = tokens.map((t) => t.length + 1);
    const total = weights.reduce((a, b) => a + b, 0);
    const span = piece.end - piece.start - 0.1;
    let at = piece.start + 0.05;
    const words = tokens.map((text, k) => {
      const startTime = at;
      at += (span * weights[k]) / total;
      return { text, startTime, endTime: at - 0.02 };
    });
    return { id: `cue-${i}`, text: piece.text!, startTime: words[0].startTime, endTime: words[words.length - 1].endTime, words };
  });
}

/** Every clip's transcript status by name. */
export const transcriptStates = (page: Page): Promise<Record<string, string>> => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
  const entries = getSourceTranscriptStore().getState().entries as Record<string, { status: string }>;
  return Object.fromEntries(useProjectStore.getState().project.mediaLibrary.items.map((item: { id: string; name: string }) => [item.name, entries[item.id]?.status ?? "none"]));
});

/**
 * Words for the talking clips, through the transcript store's own path (`adopt`), as a finished transcription would
 * write them. The page's own transcription is pointed at a companion that is not there (engine setting "companion",
 * a free port), so it ends at once with an error; this waits for that first, so it cannot land over the words.
 */
export async function adoptManifestWords(page: Page, shoot: PlanShoot): Promise<void> {
  const talking = Object.entries(shoot.manifest.clips).filter(([, c]) => c.kind === "talking").map(([file]) => file);
  await expect.poll(async () => {
    const states = await transcriptStates(page);
    return talking.every((name) => ["error", "ready"].includes(states[name]));
  }, { timeout: 90_000 }).toBe(true);
  const cues = Object.fromEntries(talking.map((file) => [file, cuesOf(shoot.manifest.clips[file].pieces)]));
  await page.evaluate(async (cues) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    for (const item of useProjectStore.getState().project.mediaLibrary.items as Array<{ id: string; name: string }>) {
      if (cues[item.name]) await getSourceTranscriptStore().getState().adopt(item, cues[item.name], "e2e-manifest");
    }
  }, cues);
  await expect.poll(async () => {
    const states = await transcriptStates(page);
    return talking.map((name) => states[name]);
  }).toEqual(talking.map(() => "ready"));
}

// ---- The export check (Part 6's, for this shoot's pictures) ---------------------------------------------------------

const SPEAKER = [[0x3a, 0x4a, 0x5a], [0x5a, 0x4a, 0x3a]];
/** The phone app: page, cards, top bar, title bar, text bar, button. Its test pattern counts as "other". */
const SCREEN = [[0xf2, 0xf2, 0xf7], [0xff, 0xff, 0xff], [0x2f, 0x6f, 0xde], [0x1c, 0x1c, 0x1e], [0xc7, 0xc7, 0xcc], [0x34, 0xc7, 0x59]];
const BROLL = [[0x6b, 0x3e, 0x26], [0xd8, 0xb4, 0x8c], [0xf4, 0xef, 0xe6]];

/** Which of the shoot's sources a pixel comes from: the nearest of their flat colours, within 45, else null. */
export function sourceOf(r: number, g: number, b: number): "speaker" | "screen" | "broll" | null {
  let best: "speaker" | "screen" | "broll" | null = null;
  let bestDistance = 45;
  for (const [name, colours] of [["speaker", SPEAKER], ["screen", SCREEN], ["broll", BROLL]] as const) {
    for (const c of colours) {
      const d = Math.abs(r - c[0]) + Math.abs(g - c[1]) + Math.abs(b - c[2]);
      if (d < bestDistance) {
        bestDistance = d;
        best = name;
      }
    }
  }
  return best;
}

export type Shares = Record<"speaker" | "screen" | "broll" | "other", number>;
export interface FrameShares { whole: Shares; first: Shares; second: Shares; orientation: "stacked" | "side-by-side" }

/**
 * Shares of each source in a frame of the export at `t`, for the whole frame and for its two halves: top and bottom
 * on a canvas taller than wide, left and right on a wider one (the split layout's own rule, plan-layouts.ts).
 */
export function frameShares(file: string, t: number, width: number, height: number): FrameShares {
  const w = width > height ? 96 : 54;
  const h = width > height ? 54 : 96;
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", t.toFixed(3), "-i", file, "-frames:v", "1", "-vf", `scale=${w}:${h}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const count = (x0: number, x1: number, y0: number, y1: number): Shares => {
    const tally: Shares = { speaker: 0, screen: 0, broll: 0, other: 0 };
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const i = (y * w + x) * 3;
        tally[sourceOf(raw[i], raw[i + 1], raw[i + 2]) ?? "other"] += 1;
      }
    }
    const total = (x1 - x0) * (y1 - y0);
    return Object.fromEntries(Object.entries(tally).map(([k, v]) => [k, v / total])) as Shares;
  };
  // A little inside each half, so the scaler's blend on the line between them does not count.
  if (width > height) return { orientation: "side-by-side", whole: count(0, w, 0, h), first: count(2, w / 2 - 2, 0, h), second: count(w / 2 + 2, w - 2, 0, h) };
  return { orientation: "stacked", whole: count(0, w, 0, h), first: count(0, w, 2, h / 2 - 2), second: count(0, w, h / 2 + 2, h - 2) };
}

/** What each layout must look like in the export. Captions (white) sit over the speaker, so the speaker is "most". */
export function checkLayout(layout: string, f: FrameShares): void {
  const note = JSON.stringify(f);
  switch (layout) {
    case "face-close":
    case "face-full":
      expect(f.whole.speaker, `${layout}: the speaker fills the frame ${note}`).toBeGreaterThan(0.8);
      return;
    case "face-top-screen-bottom":
      expect(f.first.speaker, `split: the speaker in the first half ${note}`).toBeGreaterThan(0.85);
      expect(f.second.speaker, `split: no speaker in the second half ${note}`).toBeLessThan(0.05);
      expect(f.second.screen, `split: the screen in the second half ${note}`).toBeGreaterThan(0.35);
      return;
    case "screen-only":
      expect(f.whole.speaker, `screen-only: no speaker ${note}`).toBeLessThan(0.05);
      expect(f.whole.screen, `screen-only: the screen ${note}`).toBeGreaterThan(0.35);
      return;
    case "broll-over-voice":
      expect(f.whole.speaker, `B-roll: no speaker ${note}`).toBeLessThan(0.05);
      expect(f.whole.broll, `B-roll: the B-roll fills the frame ${note}`).toBeGreaterThan(0.6);
      return;
    default:
      throw new Error(`no check for layout ${layout}`);
  }
}

/** One word per line of the key's plan that only that line says, for listening to the export. */
export const HEARD_KEYS: Record<string, string> = { hook: "tracker", one: "much", two: "question", three: "phone", four: "coffee", end: "week" };

/** Spans of the placed lines on the timeline (their speech clips), and the canvas. */
export const placedLines = (page: Page): Promise<{ lines: Record<string, { start: number; end: number; layout: string }>; width: number; height: number }> => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const project = useProjectStore.getState().project;
  const lines: Record<string, { start: number; end: number; layout: string }> = {};
  for (const track of project.timeline.tracks) {
    for (const clip of track.clips as Array<{ startTime: number; duration: number; metadata?: Record<string, unknown> }>) {
      const id = clip.metadata?.planLineId as string | undefined;
      if (!id || clip.metadata?.planPart !== "speech") continue;
      const now = lines[id] ?? { start: Infinity, end: -Infinity, layout: String(clip.metadata?.planLayout) };
      lines[id] = { ...now, start: Math.min(now.start, clip.startTime), end: Math.max(now.end, clip.startTime + clip.duration) };
    }
  }
  return { lines, width: project.settings.width, height: project.settings.height };
});

/**
 * Talking clips that say the given lines (one clip per line, `say` with 0.4 s of room each side, a flat speaker colour),
 * a phone-app screen recording and a B-roll clip, written to `dir`. For a script the agent wrote in the test.
 */
export function makeLineClips(dir: string, texts: string[]): { files: string[]; talking: Array<{ file: string; text: string; start: number; end: number }> } {
  const ff = (args: string[]) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);
  const seconds = (file: string) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
  const talking: Array<{ file: string; text: string; start: number; end: number }> = [];
  texts.forEach((text, index) => {
    const voice = join(dir, `voice-${index}.wav`);
    execFileSync("say", ["-v", "Daniel", "-o", voice, "--data-format=LEI16@16000", text]);
    const padded = join(dir, `padded-${index}.wav`);
    ff(["-i", voice, "-af", "adelay=400|400,apad=pad_dur=0.4", "-ar", "16000", "-ac", "1", padded]);
    const file = join(dir, `talk-${String(index + 1).padStart(2, "0")}.mp4`);
    ff(["-f", "lavfi", "-i", "color=c=0x3a4a5a:s=640x360:r=30", "-i", padded, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", file]);
    talking.push({ file, text, start: 0.4, end: 0.4 + seconds(voice) });
  });
  const screen = join(dir, "Screen Recording 2026-12-19 my editor.mov");
  ff(["-f", "lavfi", "-i", "color=c=0xf2f2f7:s=720x1280:r=30:d=12", "-vf", "drawbox=x=0:y=0:w=iw:h=140:color=0x2f6fde:t=fill,drawbox=x=40:y=190:w=640:h=420:color=white:t=fill", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-t", "12", screen]);
  const broll = join(dir, "desk-broll.mp4");
  ff(["-f", "lavfi", "-i", "color=c=0x6b3e26:s=640x360:r=30:d=9", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-t", "9", broll]);
  return { files: [...talking.map((t) => t.file), screen, broll], talking };
}
