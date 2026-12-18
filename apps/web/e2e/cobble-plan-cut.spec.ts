import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { importInput, openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";
import { SpeechEngine } from "../../../packages/agent-bridge/src/speech-engine";

/**
 * Making the cut from a plan (prompt 11, part 6), on a small shoot made inside the test: a talking clip (solid red,
 * with speech from `say`), a screen recording (solid blue, silent) and B-roll (solid green, silent).
 *
 *  1. The plan has six lines in six layouts; line 5 was never filmed. The Making the cut screen builds it, ticks every
 *     stage, asks the one length question, takes the answer (one line re-cut), and "Open the cut" goes to the editor.
 *  2. The cut is exported at 1080×1920. A frame at each line's middle is checked by its pixels: the halves of the split
 *     layout come from different sources, screen-only is the screen's colour, B-roll the B-roll's, the face lines the
 *     speaker's. The export is transcribed on this computer (whisper.cpp through the companion's speech engine): the
 *     lines are heard in the plan's order and the missing line is not heard.
 */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const RATE = 48_000;

interface Line { id: string; role: "hook" | "line" | "end"; text: string; layout: string; key: string; filmed: boolean }
const LINES: Line[] = [
  { id: "L1", role: "hook", text: "Nobody tells you how long editing takes.", layout: "face-close", key: "nobody", filmed: true },
  { id: "L2", role: "line", text: "I timed my last video at six hours.", layout: "face-top-screen-bottom", key: "hours", filmed: true },
  { id: "L3", role: "line", text: "So I built a tool that does the boring part.", layout: "screen-only", key: "boring", filmed: true },
  { id: "L4", role: "line", text: "It matches every clip to the script.", layout: "broll-over-voice", key: "script", filmed: true },
  { id: "L5", role: "line", text: "This sentence about penguins was never recorded.", layout: "face-full", key: "penguins", filmed: false },
  { id: "L6", role: "end", text: "Follow along for part two.", layout: "face-full", key: "follow", filmed: true },
];
const RED = [176, 58, 46];
const BLUE = [31, 79, 216];
const GREEN = [46, 157, 74];

const hex = (rgb: number[]) => `0x${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

function wavHeader(bytes: number): Buffer {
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

interface Shoot { dir: string; talking: string; screen: string; broll: string; spans: Record<string, { start: number; end: number }>; words: Array<{ text: string; start: number; end: number }> }

/** The shoot: each filmed line spoken by `say`, its silence trimmed, with 0.9 s of room between lines. */
function makeShoot(): Shoot {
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
function sourceOf(r: number, g: number, b: number): "speaker" | "screen" | "broll" | null {
  const near = (c: number[]) => Math.abs(r - c[0]) + Math.abs(g - c[1]) + Math.abs(b - c[2]) < 90;
  return near(RED) ? "speaker" : near(BLUE) ? "screen" : near(GREEN) ? "broll" : null;
}

/** Shares of each source in the top and bottom halves of the export's frame at `t` (read at 54×96). */
function frameAt(file: string, t: number): { top: Record<string, number>; bottom: Record<string, number> } {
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

async function setPlan(page: Page, shoot: Shoot): Promise<string> {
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

interface CutState {
  order: string[];
  lines: Record<string, { start: number; end: number; layout: string }>;
  decisions: Array<{ id: string; lineId: string; answer?: string; answeredBy?: string; kind: string }>;
  pictureIn: Record<string, number>;
  autoChanges: Array<{ kind: string; lineId?: string; status: string }>;
  captions: number;
  undoLabel: string | null;
}

const cutState = (page: Page): Promise<CutState> => page.evaluate(async () => {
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

test("make the cut from a plan: build, answer the length question, open the editor, export and check it", async ({ page }) => {
  test.setTimeout(600_000);
  const shoot = makeShoot();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const port = await freePort();
  try {
    await openEditor(page, shoot.talking, `/?bridgePort=${port}`);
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
    const projectId = await setPlan(page, shoot);

    // ---- The Making the cut screen builds it ----------------------------------------------------------------
    await page.evaluate((id) => { location.hash = `#/project/${id}/cut`; }, projectId);
    await expect(page.getByTestId("cut-screen")).toBeVisible();
    for (const stage of ["match", "pick", "layouts", "captions", "check"]) {
      await expect(page.getByTestId(`cut-stage-${stage}`)).toHaveAttribute("data-state", "done", { timeout: 60_000 });
    }
    await expect(page.getByTestId("cut-stage-match")).toHaveText(/Matched clips to your 6 lines/);
    const built = await cutState(page);
    expect(built.order).toEqual(["L1", "L2", "L3", "L4", "L6"]);
    expect(built.lines.L5).toBeUndefined();
    expect(built.captions).toBeGreaterThan(5);

    // ---- One question: the screen recording for line 1 (L2; the first is the hook) is longer than the line --------------------------------
    const question = page.getByTestId("cut-question");
    await expect(question).toBeVisible();
    const heading = (await question.getByRole("heading").textContent()) ?? "";
    expect(heading).toMatch(/^The screen recording for line 1 runs [\d.]+ s longer\. Which part\?$/);
    expect(heading.trim().split(/\s+/).length).toBeLessThanOrEqual(14);
    const options = question.getByRole("button", { name: /Use the/ });
    await expect(options).toHaveCount(3);
    await expect(options.first()).toContainText("Use the first part");
    await expect(options.first()).toContainText("Recommended");
    await expect(question.getByTestId("cut-thumb")).toHaveCount(1);
    // No agent is connected in the panel, so there is no "Something else" field.
    await expect(question.getByLabel("Something else")).toHaveCount(0);
    for (const button of await question.getByRole("button").all()) {
      const box = await button.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    const before = built.pictureIn.L2;
    await page.getByTestId("cut-option-middle").click();
    await expect(page.getByTestId("cut-done")).toBeVisible({ timeout: 30_000 });
    const answered = await cutState(page);
    expect(answered.decisions.find((d) => d.lineId === "L2")).toMatchObject({ answer: "middle", answeredBy: "person" });
    expect(answered.pictureIn.L2).toBeGreaterThan(before + 1);
    expect(answered.order).toEqual(built.order);
    // Only line 2's clips were replaced; the others did not move (line 2 kept its length).
    for (const id of ["L1", "L3", "L4", "L6"]) expect(answered.lines[id].start).toBeCloseTo(built.lines[id].start, 3);
    expect(answered.autoChanges.some((c) => c.kind === "picture-length" && c.lineId === "L2")).toBe(false);

    // ---- Open the cut ----------------------------------------------------------------------------------------
    await page.getByTestId("cut-open").click();
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("cut-screen")).toHaveCount(0);

    // ---- Export at 1080×1920 and check it by its pixels and its sound ----------------------------------------
    const companion = await startCompanion(page, port);
    await expectPaired(page);
    try {
      const downloading = page.waitForEvent("download", { timeout: 300_000 });
      const reply = await companion.mcp("export").call("export_project", { width: 1080, height: 1920, fps: 30 }, 400_000);
      expect(reply).toMatch(/^Done\. Saved .*1080x1920/);
      const file = join(shoot.dir, "export.mp4");
      await (await downloading).saveAs(file);
      const probe = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]).toString().trim();
      expect(probe).toBe("1080,1920");

      const cut = await cutState(page);
      const checks: Record<string, (f: ReturnType<typeof frameAt>) => void> = {
        "face-close": (f) => { expect(f.top.speaker).toBeGreaterThan(0.9); expect(f.bottom.speaker).toBeGreaterThan(0.6); },
        "face-full": (f) => { expect(f.top.speaker).toBeGreaterThan(0.9); expect(f.bottom.speaker).toBeGreaterThan(0.6); },
        // The two halves come from different sources: the speaker on top, the screen below.
        "face-top-screen-bottom": (f) => { expect(f.top.speaker).toBeGreaterThan(0.9); expect(f.bottom.screen).toBeGreaterThan(0.6); expect(f.bottom.speaker).toBeLessThan(0.05); },
        // The frame is the screen clip's.
        "screen-only": (f) => { expect(f.top.screen).toBeGreaterThan(0.9); expect(f.bottom.screen).toBeGreaterThan(0.6); expect(f.top.speaker + f.bottom.speaker).toBeLessThan(0.05); },
        "broll-over-voice": (f) => { expect(f.top.broll).toBeGreaterThan(0.9); expect(f.bottom.broll).toBeGreaterThan(0.6); },
      };
      for (const line of LINES.filter((l) => l.filmed)) {
        const span = cut.lines[line.id];
        const middle = (span.start + span.end) / 2;
        const frame = frameAt(file, middle);
        test.info().annotations.push({ type: "frame", description: `${line.id} ${line.layout} at ${middle.toFixed(2)} s: top ${JSON.stringify(frame.top)} bottom ${JSON.stringify(frame.bottom)}` });
        checks[line.layout](frame);
      }

      // The sound: the lines in the plan's order, the missing one absent.
      const root = process.env.COBBLE_SPEECH_ROOT ?? repo;
      const engine = new SpeechEngine({ root });
      const status = engine.status();
      if (!status.ready) {
        test.info().annotations.push({ type: "NOT TESTED", description: `Transcribing the export: ${status.problem ?? "the speech engine is not ready"} (set COBBLE_SPEECH_ROOT to a checkout where pnpm cobble set it up).` });
      } else {
        const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
        const heard = await engine.transcribe(pcm);
        const text = heard.words.map((word: { text: string }) => word.text.toLowerCase().replace(/[^a-z']/g, "")).join(" ");
        test.info().annotations.push({ type: "heard", description: text });
        const at = LINES.filter((l) => l.filmed).map((l) => text.indexOf(l.key));
        expect(at.every((index) => index >= 0), `every filmed line is heard: ${text}`).toBe(true);
        expect([...at].sort((a, b) => a - b)).toEqual(at);
        expect(text).not.toContain("penguin");
      }
    } finally {
      await companion.close();
    }
    expect(errors).toEqual([]);
  } finally {
    if (existsSync(shoot.dir) && !process.env.KEEP_PLAN_SHOOT) rmSync(shoot.dir, { recursive: true, force: true });
    else if (process.env.KEEP_PLAN_SHOOT) console.log(`shoot kept at ${shoot.dir}`);
  }
});
