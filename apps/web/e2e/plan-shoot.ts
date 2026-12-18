import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";

/**
 * A small plan shoot made inside a test (prompt 11, parts 6 to 8): a talking clip (solid red, with speech from `say`),
 * a screen recording (solid blue, silent) and B-roll (solid green, silent); a six-line plan in six layouts whose line 5
 * was never filmed; and readers for the cut. Shared by cobble-plan-cut.spec.ts and cobble-plan-check.spec.ts.
 */

export const RATE = 48_000;

export interface Line { id: string; role: "hook" | "line" | "end"; text: string; layout: string; key: string; filmed: boolean }
export const LINES: Line[] = [
  { id: "L1", role: "hook", text: "Nobody tells you how long editing takes.", layout: "face-close", key: "nobody", filmed: true },
  { id: "L2", role: "line", text: "I timed my last video at six hours.", layout: "face-top-screen-bottom", key: "hours", filmed: true },
  { id: "L3", role: "line", text: "So I built a tool that does the boring part.", layout: "screen-only", key: "boring", filmed: true },
  { id: "L4", role: "line", text: "It matches every clip to the script.", layout: "broll-over-voice", key: "script", filmed: true },
  { id: "L5", role: "line", text: "This sentence about penguins was never recorded.", layout: "face-full", key: "penguins", filmed: false },
  { id: "L6", role: "end", text: "Follow along for part two.", layout: "face-full", key: "follow", filmed: true },
];
export const RED = [176, 58, 46];
export const BLUE = [31, 79, 216];
export const GREEN = [46, 157, 74];

export const hex = (rgb: number[]) => `0x${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

export function wavHeader(bytes: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + bytes, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(bytes, 40);
  return header;
}

export interface Shoot { dir: string; talking: string; screen: string; broll: string; spans: Record<string, { start: number; end: number }>; words: Array<{ text: string; start: number; end: number }> }

/** The shoot: each filmed line spoken by `say`, its silence trimmed, with 0.9 s of room between lines. */
export function makeShoot(): Shoot {
  const dir = mkdtempSync(join(tmpdir(), "cobble-plan-cut-"));
  const parts: Buffer[] = [];
  const spans: Shoot["spans"] = {};
  const words: Shoot["words"] = [];
  const gap = Buffer.alloc(Math.round(0.9 * RATE) * 2);
  let at = 0;
  parts.push(gap);
  at += 0.9;
  for (const line of LINES.filter((l) => l.filmed)) {
    const aiff = join(dir, `${line.id}.aiff`);
    execFileSync("say", ["-o", aiff, line.text]);
    const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", aiff, "-af", "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
    const seconds = pcm.length / 2 / RATE;
    spans[line.id] = { start: at, end: at + seconds };
    // The words spread over the line by their length (what a transcript would give, near enough).
    const tokens = line.text.split(" ");
    const weights = tokens.map((token) => token.length + 1);
    const total = weights.reduce((sum, w) => sum + w, 0);
    let t = at;
    for (let i = 0; i < tokens.length; i += 1) {
      const length = (seconds * weights[i]) / total;
      words.push({ text: tokens[i], start: t + 0.01, end: t + length - 0.02 });
      t += length;
    }
    parts.push(pcm, gap);
    at += seconds + 0.9;
  }
  const audio = Buffer.concat(parts);
  const wav = join(dir, "talking.wav");
  writeFileSync(wav, Buffer.concat([wavHeader(audio.length), audio]));
  const talking = join(dir, "talking.mp4");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${hex(RED)}:s=540x960:r=30`, "-i", wav, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", talking]);
  const screen = join(dir, "screen.mp4");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${hex(BLUE)}:s=1280x720:r=30:d=20`, "-c:v", "libx264", "-pix_fmt", "yuv420p", screen]);
  const broll = join(dir, "broll.mp4");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${hex(GREEN)}:s=1280x720:r=30:d=8`, "-c:v", "libx264", "-pix_fmt", "yuv420p", broll]);
  return { dir, talking, screen, broll, spans, words };
}

/** Which of the three sources a pixel is, or null. */
export function sourceOf(r: number, g: number, b: number): "speaker" | "screen" | "broll" | null {
  const near = (c: number[]) => Math.abs(r - c[0]) + Math.abs(g - c[1]) + Math.abs(b - c[2]) < 90;
  return near(RED) ? "speaker" : near(BLUE) ? "screen" : near(GREEN) ? "broll" : null;
}

/** Shares of each source in the top and bottom halves of the export's frame at `t` (read at 54×96). */
export function frameAt(file: string, t: number): { top: Record<string, number>; bottom: Record<string, number> } {
  const w = 54;
  const h = 96;
  const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", t.toFixed(3), "-i", file, "-frames:v", "1", "-vf", `scale=${w}:${h}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const count = (from: number, to: number) => {
    const tally: Record<string, number> = { speaker: 0, screen: 0, broll: 0, other: 0 };
    // Rows a little inside the half, so the scaler's blend at the line between the halves does not count.
    for (let y = from; y < to; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 3;
        tally[sourceOf(raw[i], raw[i + 1], raw[i + 2]) ?? "other"] += 1;
      }
    }
    const total = (to - from) * w;
    return Object.fromEntries(Object.entries(tally).map(([k, v]) => [k, v / total]));
  };
  return { top: count(2, h / 2 - 2), bottom: count(h / 2 + 2, h - 2) };
}

export async function setPlan(page: Page, shoot: Shoot): Promise<string> {
  return page.evaluate(async ({ lines, spans }) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const { runPlanActions, planAction } = await import("/src/video-plan/plan-commands.ts" as string);
    const project = useProjectStore.getState().project;
    const id = (name: string) => project.mediaLibrary.items.find((item: { name: string }) => item.name === name).id;
    const talking = id("talking.mp4");
    const screen = id("screen.mp4");
    const broll = id("broll.mp4");
    const span = (lineId: string) => ({ mediaId: talking, sourceIn: spans[lineId].start - 0.25, sourceOut: spans[lineId].end + 0.25 });
    const length = (lineId: string) => spans[lineId].end - spans[lineId].start;
    const plan = {
      id: "plan-e2e", version: 1, source: "pasted", updatedAt: 1,
      lines: lines.map((line: { id: string; role: string; text: string; layout: string }) => ({ id: line.id, role: line.role, text: line.text, layout: line.layout, editedByPerson: false })),
    };
    const pictures: Record<string, { mediaId: string; sourceIn: number; sourceOut: number }> = {
      // About 3 s longer than the line: a question.
      L2: { mediaId: screen, sourceIn: 2, sourceOut: 2 + length("L2") + 3.2 },
      // About as long as the line: no question.
      L3: { mediaId: screen, sourceIn: 12, sourceOut: 12 + length("L3") + 0.5 },
      L4: { mediaId: broll, sourceIn: 0.5, sourceOut: 0.5 + length("L4") + 0.5 },
    };
    const matches = lines.map((line: { id: string; filmed: boolean }) =>
      line.filmed
        ? { lineId: line.id, status: "matched", speech: span(line.id), candidates: [span(line.id)], confidence: 0.9, chosenBy: "cobble", ...(pictures[line.id] ? { picture: pictures[line.id], pictureStatus: "matched" } : {}) }
        : { lineId: line.id, status: "missing", candidates: [], confidence: 0, chosenBy: "cobble" });
    const result = await runPlanActions("Plan for the test", [
      planAction("plan/set", { plan, matches }),
      planAction("plan/setState", { patch: { mediaKinds: { [talking]: { kind: "talking", chosenBy: "person" }, [screen]: { kind: "screen", chosenBy: "person" }, [broll]: { kind: "broll", chosenBy: "person" } } } }),
    ]);
    if (!result.success) throw new Error(JSON.stringify(result.error));
    return project.id as string;
  }, { lines: LINES, spans: shoot.spans });
}

export interface CutState {
  order: string[];
  lines: Record<string, { start: number; end: number; layout: string }>;
  decisions: Array<{ id: string; lineId: string; answer?: string; answeredBy?: string; kind: string }>;
  pictureIn: Record<string, number>;
  autoChanges: Array<{ kind: string; lineId?: string; status: string }>;
  captions: number;
  undoLabel: string | null;
}

export const cutState = (page: Page): Promise<CutState> => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const project = useProjectStore.getState().project;
  const clips = project.timeline.tracks.flatMap((track: { clips: unknown[] }) => track.clips) as Array<{ startTime: number; duration: number; inPoint: number; metadata?: Record<string, unknown> }>;
  const lines: CutState["lines"] = {};
  const pictureIn: Record<string, number> = {};
  for (const clip of clips) {
    const id = clip.metadata?.planLineId as string | undefined;
    if (!id) continue;
    const now = lines[id] ?? { start: Infinity, end: -Infinity, layout: String(clip.metadata?.planLayout) };
    if (clip.metadata?.planPart === "speech") lines[id] = { ...now, start: Math.min(now.start, clip.startTime), end: Math.max(now.end, clip.startTime + clip.duration) };
    if (clip.metadata?.planPart === "picture") pictureIn[id] = clip.inPoint;
  }
  const order = Object.entries(lines).sort((a, b) => a[1].start - b[1].start).map(([id]) => id);
  const history = useProjectStore.getState().actionExecutor.getHistory();
  return {
    order,
    lines,
    pictureIn,
    decisions: project.videoPlan.decisions,
    autoChanges: project.videoPlan.autoChanges,
    captions: (project.timeline.subtitles ?? []).length,
    undoLabel: history.peekUndo()?.action?.type ?? null,
  };
});


/** The editor with the shoot imported, the talking clip's transcript in, and the plan set. Returns the project id. */
export async function openShoot(page: Page, shoot: Shoot, entry = "/"): Promise<string> {
  const { importInput, openEditor } = await import("./helpers");
  await openEditor(page, shoot.talking, entry);
  await importInput(page).setInputFiles([shoot.screen, shoot.broll]);
  await page.getByLabel("Select media screen.mp4").waitFor({ timeout: 90_000 });
  await page.getByLabel("Select media broll.mp4").waitFor({ timeout: 90_000 });
  // The transcript of the talking clip, as the transcriber would give it.
  await page.evaluate(async (words) => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items.find((item: { name: string }) => item.name === "talking.mp4");
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words } } } });
  }, shoot.words);
  return setPlan(page, shoot);
}

/** Builds the cut from the plan in the page (the code the Making the cut screen runs). */
export async function buildCut(page: Page): Promise<void> {
  const error = await page.evaluate(async () => {
    const { runCutBuild } = await import("/src/video-plan/plan-build-apply.ts" as string);
    const outcome = await runCutBuild({ track: false });
    return outcome.ok ? null : outcome.error;
  });
  if (error) throw new Error(`the cut was not built: ${error}`);
}
