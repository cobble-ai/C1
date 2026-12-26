import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openBlank } from "./home-doors";

/**
 * Part 4: New video, clips and plan together. Six clips (made here with ffmpeg and say, in a temp folder) dropped on
 * Home arrive already added; each gets a kind from its words (adopted here as a transcript would arrive, because the
 * speech model is too heavy for CI), the plan is pasted, Continue saves both. Also: no plan, Skip to editor as it has
 * always been, a broken file, re-tagging a clip, and Home's "Add clips" card.
 */

type Hook = { __openreelE2E: { project: { getState(): Record<string, any> } } };

const DIR = join(tmpdir(), "cobble-new-video-e2e-v1");
const clip = (name: string) => join(DIR, name);
const SCREEN = "Screen Recording 2026-05-01 at 10.00.00.mp4";

function ffmpeg(...args: string[]) {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: "ignore" });
}

/** Made once per run: three talking clips (a voice from `say`, a tone where `say` is missing), two B-roll, one screen recording. */
function makeClips(): void {
  mkdirSync(DIR, { recursive: true });
  if (existsSync(clip("done.txt"))) return;
  const sentences = ["Everyone says edit faster, but nobody says plan first.", "I tried three tools last week and each one cut my best line.", "So I wrote the plan first and filmed to it."];
  sentences.forEach((text, index) => {
    const voice = clip(`voice-${index}.aiff`);
    let audio: string[];
    try {
      execFileSync("say", ["-o", voice, text], { stdio: "ignore" });
      audio = ["-i", voice];
    } catch {
      audio = ["-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=4"];
    }
    ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=8", ...audio, "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", clip(`talk-${index + 1}.mp4`));
  });
  ffmpeg("-f", "lavfi", "-i", "smptebars=size=320x180:rate=30:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", clip("broll-1.mp4"));
  ffmpeg("-f", "lavfi", "-i", "color=c=teal:size=320x180:rate=30:duration=3", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", clip("broll-2.mp4"));
  ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", clip(SCREEN));
  writeFileSync(clip("broken.mp4"), Buffer.from("this is not a movie ".repeat(40)));
  writeFileSync(clip("notes.txt"), "just some notes");
  writeFileSync(clip("done.txt"), "ok");
}

const SIX = ["talk-1.mp4", "talk-2.mp4", "talk-3.mp4", "broll-1.mp4", "broll-2.mp4", SCREEN];

const PLAN = `COBBLE PLAN
HOOK | "Everyone says edit faster." | face-close
1 | "I tried three tools last week." | face-top-screen-bottom | screen: the editor
2 | "Each one cut my best line." | screen-only | the timeline
3 | "So I wrote the plan first." | broll-over-voice | notebook, pen
4 | "Then I filmed to it." | face-close
END | "Try it and tell me." | face-close`;

async function toHome(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto("/");
}

/** Words arrive the way a transcription would write them: the share is how much of each clip speech covers. */
async function adoptWords(page: Page, shares: Record<string, number>) {
  await page.evaluate(async (wanted) => {
    const { getSourceTranscriptStore } = await import(/* @vite-ignore */ "/src/stores/source-transcript-store.ts" as string);
    const store = (window as unknown as Hook).__openreelE2E.project.getState();
    for (const item of store.project.mediaLibrary.items) {
      const share = wanted[item.name];
      if (share === undefined) continue;
      const end = item.metadata.duration * share;
      const words: Array<{ text: string; startTime: number; endTime: number }> = [];
      for (let at = 0.1; at + 0.4 <= end; at += 0.45) words.push({ text: "word", startTime: at, endTime: at + 0.4 });
      const cues = words.length ? [{ id: `cue-${item.id}`, text: words.map((w) => w.text).join(" "), startTime: words[0].startTime, endTime: words[words.length - 1].endTime, words }] : [];
      await getSourceTranscriptStore().getState().adopt(item, cues, "e2e");
    }
  }, shares);
}

const SHARES: Record<string, number> = { "talk-1.mp4": 0.9, "talk-2.mp4": 0.8, "talk-3.mp4": 0.7, "broll-2.mp4": 0 };

const kinds = (page: Page) => page.getByTestId("nv-clip").evaluateAll((rows) => rows.map((row) => [row.querySelector("strong")?.textContent, row.getAttribute("data-kind")]));
const planState = (page: Page) => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan ?? null);
const projectState = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as Hook).__openreelE2E.project.getState();
    return {
      id: s.project.id as string,
      name: s.project.name as string,
      media: s.project.mediaLibrary.items.map((i: any) => i.name as string),
      placed: s.project.timeline.tracks.flatMap((t: any) => t.clips.map((c: any) => ({ track: t.name as string, media: s.project.mediaLibrary.items.find((i: any) => i.id === c.mediaId)?.name as string }))),
      canvas: [s.project.settings.width, s.project.settings.height],
    };
  });

test.describe("New video", () => {
  test.beforeAll(makeClips);

  test("six clips dropped on Home arrive added, get kinds, a pasted plan is read, Continue saves both", async ({ page }) => {
    test.setTimeout(240_000);
    await toHome(page);
    await page.getByTestId("home-files").setInputFiles(SIX.map(clip));
    await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).hash).toMatch(/^#\/new-video/);
    await expect(page.getByTestId("nv-clip")).toHaveCount(6, { timeout: 120_000 });

    // Each clip shows a picture, a length and a kind; Continue waits for nothing but the clips.
    for (const row of await page.getByTestId("nv-clip").all()) {
      await expect(row.locator("img")).toBeVisible();
      await expect(row.getByTestId("nv-clip-length")).toHaveText(/^\d+:\d\d$/);
    }
    await adoptWords(page, SHARES);
    await expect.poll(() => kinds(page), { timeout: 30_000 }).toEqual([
      ["talk-1.mp4", "talking"], ["talk-2.mp4", "talking"], ["talk-3.mp4", "talking"], ["broll-1.mp4", "broll"], ["broll-2.mp4", "broll"], [SCREEN, "screen"],
    ]);
    await expect(page.getByTestId("nv-clip").first().getByTestId("nv-clip-status")).toHaveText("Transcribed");

    // No agent here: the tidy button is not offered.
    await expect(page.getByTestId("nv-tidy")).toHaveCount(0);
    await expect(page.getByTestId("nv-use-with")).toBeVisible();
    await expect(page.getByTestId("nv-plan").getByRole("tab")).toHaveCount(0);

    await page.getByTestId("nv-paste").fill(PLAN);
    await expect(page.getByTestId("nv-parse").getByRole("status")).toHaveText("Found 6 lines, 6 shots");
    await expect(page.getByTestId("nv-unsure")).toHaveCount(0);

    await expect(page.getByTestId("nv-continue")).toBeEnabled();
    await page.getByTestId("nv-continue").click();
    await expect(page.getByTestId("plan-screen")).toBeAttached({ timeout: 30_000 });
    expect(new URL(page.url()).hash).toMatch(/^#\/project\/[^/]+\/plan$/);

    const plan = await planState(page);
    expect(plan.plan.source).toBe("pasted");
    expect(plan.plan.lines.map((l: any) => l.text)).toEqual(["Everyone says edit faster.", "I tried three tools last week.", "Each one cut my best line.", "So I wrote the plan first.", "Then I filmed to it.", "Try it and tell me."]);
    expect(plan.plan.lines.map((l: any) => l.layout)).toEqual(["face-close", "face-top-screen-bottom", "screen-only", "broll-over-voice", "face-close", "face-close"]);
    const state = await projectState(page);
    const byName = Object.fromEntries(
      await page.evaluate(() => {
        const s = (window as unknown as Hook).__openreelE2E.project.getState();
        return s.project.mediaLibrary.items.map((i: any) => [i.name, s.project.videoPlan.mediaKinds[i.id]]);
      }),
    );
    expect(Object.fromEntries(Object.entries(byName).map(([name, tag]: [string, any]) => [name, [tag.kind, tag.chosenBy]]))).toEqual({
      "talk-1.mp4": ["talking", "cobble"], "talk-2.mp4": ["talking", "cobble"], "talk-3.mp4": ["talking", "cobble"], "broll-1.mp4": ["broll", "cobble"], "broll-2.mp4": ["broll", "cobble"], [SCREEN]: ["screen", "cobble"],
    });
    expect(byName["talk-1.mp4"].reason).toMatch(/Speech covers \d+% of the clip, more than 30%/);
    // Continue places nothing: that is the plan view's and the cut's job.
    expect(state.placed).toEqual([]);
    expect(state.media).toHaveLength(6);
  });

  test("Continue pressed while clips are still being added is remembered, and goes on by itself once they are heard", async ({ page }) => {
    test.setTimeout(240_000);
    await toHome(page);
    // Test clips are in within a moment, so the page presses the button itself, the instant it can be pressed.
    await page.evaluate(() => {
      const watch = new MutationObserver(() => {
        const go = document.querySelector<HTMLButtonElement>('[data-testid="nv-continue"][data-waiting]');
        if (!go || go.disabled) return;
        watch.disconnect();
        (window as unknown as { clipsWhenPressed: number }).clipsWhenPressed = document.querySelectorAll('[data-testid="nv-clip"]').length;
        go.click();
      });
      watch.observe(document.body, { childList: true, subtree: true, attributes: true });
    });
    await page.getByTestId("home-files").setInputFiles(SIX.map(clip));
    const go = page.getByTestId("nv-continue");
    await expect(go).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    expect(await page.evaluate(() => (window as unknown as { clipsWhenPressed: number }).clipsWhenPressed), "pressed while clips were still being added").toBeLessThan(6);
    await expect(go).toHaveText("Continue when heard");
    await expect(page.getByTestId("nv-why")).toContainText("Then I'll go on by myself.");
    await expect(page.getByTestId("nv-clip")).toHaveCount(6, { timeout: 120_000 });
    await adoptWords(page, SHARES);
    await expect(page.getByTestId("plan-screen")).toBeAttached({ timeout: 60_000 });
  });

  test("clips with no script pasted, Continue: the plan view drafts a plan from the clips", async ({ page }) => {
    test.setTimeout(240_000);
    await toHome(page);
    await page.getByTestId("home-new-video").click();
    await expect(page.getByTestId("new-video-screen")).toBeVisible();
    // Nothing to continue with yet: Cobble waits in the drop area, which says what comes first.
    await expect(page.getByTestId("nv-continue")).toBeDisabled();
    await expect(page.getByTestId("nv-drop")).toContainText("Drop your clips here");
    await expect(page.getByTestId("nv-why")).toHaveText("");

    await page.getByTestId("nv-files").setInputFiles(["talk-1.mp4", "talk-2.mp4", "broll-1.mp4"].map(clip));
    await expect(page.getByTestId("nv-clip")).toHaveCount(3, { timeout: 120_000 });
    await adoptWords(page, { "talk-1.mp4": 0.9, "talk-2.mp4": 0.8 });
    // An empty box is "no plan": there is nothing to choose, and it says what happens then (prompt 28).
    await expect(page.getByTestId("nv-paste")).toHaveAttribute("placeholder", "Paste it here. Or skip it, and I'll plan from your clips.");
    await expect(page.getByTestId("nv-paste")).toHaveValue("");
    await expect(page.getByTestId("nv-continue")).toBeEnabled();
    await page.getByTestId("nv-continue").click();
    await expect(page.getByTestId("plan-screen")).toBeAttached({ timeout: 30_000 });
    expect(new URL(page.url()).hash).toMatch(/^#\/project\/[^/]+\/plan$/);
    // The plan was empty, so the plan view drafts one from the clips by itself, and keeps the kinds.
    await expect.poll(async () => (await planState(page)).plan.lines.length, { timeout: 60_000 }).toBeGreaterThan(0);
    const plan = await planState(page);
    expect(plan.plan.source).toBe("drafted-from-clips");
    expect(plan.plan.lines[0].role).toBe("hook");
    await expect(page.getByTestId("plan-source")).toHaveText("Cobble's draft");
    expect(Object.values(plan.mediaKinds).map((tag: any) => tag.kind).sort()).toEqual(["broll", "talking", "talking"]);
  });

  test("Skip to editor opens the editor as dropping on Home always has: clips imported, main footage placed, nothing else", async ({ page }) => {
    test.setTimeout(240_000);
    await toHome(page);
    await page.getByTestId("home-files").setInputFiles(["talk-1.mp4", "broll-1.mp4", SCREEN].map(clip));
    await expect(page.getByTestId("nv-clip")).toHaveCount(3, { timeout: 120_000 });
    await page.getByTestId("nv-paste").fill(PLAN);
    await page.getByTestId("nv-skip").click();
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 90_000 });
    expect(new URL(page.url()).hash).toBe("#/editor");
    const state = await projectState(page);
    expect(state.media.sort()).toEqual(["Screen Recording 2026-05-01 at 10.00.00.mp4", "broll-1.mp4", "talk-1.mp4"]);
    expect(state.name).toBe("talk-1");
    // Only the longest clip with sound is on the timeline, on Main, at the start.
    expect(state.placed).toEqual([{ track: "Main", media: "talk-1.mp4" }]);
    expect(state.canvas).toEqual([320, 180]);
    // Nothing of the plan or the kinds was saved.
    expect(await planState(page)).toBeNull();
  });

  test("a file that cannot be read shows in red with the reason; the others carry on", async ({ page }) => {
    test.setTimeout(240_000);
    await toHome(page);
    await page.getByTestId("home-new-video").click();
    await page.getByTestId("nv-files").setInputFiles(["broken.mp4", "talk-1.mp4", "notes.txt"].map(clip));
    await expect(page.getByTestId("nv-clip")).toHaveCount(1, { timeout: 120_000 });
    await expect(page.getByTestId("nv-broken")).toHaveCount(2);
    const broken = page.getByTestId("nv-broken");
    await expect(broken.filter({ hasText: "broken.mp4" })).toContainText("This file is broken or not a kind I can read.");
    await expect(broken.filter({ hasText: "notes.txt" })).toContainText("This isn't a video, sound or picture.");
    await expect(broken.first()).toHaveAttribute("data-broken", "true");
    const color = await broken.first().evaluate((row) => getComputedStyle(row.querySelector(".bad")!).color);
    expect(color).toBe("rgb(255, 99, 105)"); // --danger (src/brand/app-tokens.css)
    // The good clip is there and Continue works with it.
    await expect(page.getByTestId("nv-continue")).toBeEnabled();
    await broken.filter({ hasText: "notes.txt" }).getByRole("button", { name: /^Remove/ }).click();
    await expect(page.getByTestId("nv-broken")).toHaveCount(1);
  });

  test("a click re-tags a clip, the choice is kept when words arrive, and it is saved as the person's", async ({ page }) => {
    test.setTimeout(240_000);
    await toHome(page);
    await page.getByTestId("home-new-video").click();
    await page.getByTestId("nv-files").setInputFiles(["talk-1.mp4", "broll-1.mp4"].map(clip));
    await expect(page.getByTestId("nv-clip")).toHaveCount(2, { timeout: 120_000 });
    // talk-1 has sound and no words yet, so its kind is being checked; the silent clip is already B-roll.
    const talk = page.getByTestId("nv-clip").filter({ hasText: "talk-1.mp4" });
    const broll = page.getByTestId("nv-clip").filter({ hasText: "broll-1.mp4" });
    await expect(broll).toHaveAttribute("data-kind", "broll");
    await broll.getByTestId("nv-kind").selectOption("screen");
    await expect(broll).toHaveAttribute("data-kind", "screen");
    await expect(broll.getByTestId("nv-kind")).toHaveAttribute("data-person", "true");
    await adoptWords(page, { "talk-1.mp4": 0.9 });
    await expect(talk).toHaveAttribute("data-kind", "talking");
    await expect(broll).toHaveAttribute("data-kind", "screen");

    await page.getByTestId("nv-continue").click();
    await expect(page.getByTestId("plan-screen")).toBeAttached({ timeout: 30_000 });
    const saved = await page.evaluate(() => {
      const s = (window as unknown as Hook).__openreelE2E.project.getState();
      return s.project.mediaLibrary.items.map((i: any) => [i.name, s.project.videoPlan.mediaKinds[i.id].kind, s.project.videoPlan.mediaKinds[i.id].chosenBy]);
    });
    expect(saved).toEqual([["talk-1.mp4", "talking", "cobble"], ["broll-1.mp4", "screen", "person"]]);
  });

  test("a project with a script and no clips says Add clips; the script is filled in on My script; kinds keep the script", async ({ page }) => {
    test.setTimeout(240_000);
    await toHome(page);
    await openBlank(page);
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    const id = await page.evaluate(async () => {
      const s = (window as unknown as Hook).__openreelE2E.project.getState();
      const line = (n: number, role: string, text: string) => ({ id: `l${n}`, role, text, layout: "face-close", editedByPerson: true });
      const plan = { id: "p1", version: 1, source: "written", updatedAt: 1, lines: [line(1, "hook", "Plan first."), line(2, "line", "Then film."), line(3, "end", "Then cut.")] };
      await s.executeAction({ type: "plan/set", id: "a1", timestamp: Date.now(), params: { plan } });
      await s.forceSave();
      return s.project.id as string;
    });
    await page.evaluate(() => { location.hash = "#/home"; });
    const card = page.getByTestId("project-card").first();
    await expect(card.getByTestId("project-stage")).toHaveText("Needs clips");
    await expect(card.getByTestId("project-next")).toHaveText("Add clips");
    await card.getByTestId("project-next").click();
    await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).hash).toBe(`#/new-video?projectId=${id}`);
    await expect(page.getByTestId("nv-tab-script")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("nv-script").locator("li")).toHaveCount(3);
    await expect(page.getByTestId("nv-script")).toContainText("Plan first.");

    await page.getByTestId("nv-files").setInputFiles([clip("talk-1.mp4")]);
    await expect(page.getByTestId("nv-clip")).toHaveCount(1, { timeout: 120_000 });
    // The clip is still being listened to, and nothing here needs its words.
    await page.getByTestId("nv-continue-anyway").click();
    await expect(page.getByTestId("plan-screen")).toBeAttached({ timeout: 30_000 });
    const plan = await planState(page);
    expect(plan.plan.lines.map((l: any) => l.text)).toEqual(["Plan first.", "Then film.", "Then cut."]);
    expect(plan.plan.source).toBe("written");
    // Once it has a clip the card stops offering Add clips.
    await page.evaluate(async () => { await (window as unknown as Hook).__openreelE2E.project.getState().forceSave(); location.hash = "#/home"; });
    await expect(page.getByTestId("project-card").first()).toBeVisible();
    await expect(page.locator('[data-testid="project-next"][data-action="add-clips"]')).toHaveCount(0);
  });
});
