import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { importInput, openEditor } from "./helpers";
import { cutState, frameAt, LINES, makeShoot, setPlan } from "./plan-shoot";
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
