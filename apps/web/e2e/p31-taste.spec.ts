import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { connect, home, jsonLines } from "./buddy-kit";
import { buildCut, makeShoot, openShoot } from "./plan-shoot";

/**
 * Prompt 31, with a stand-in agent and the sample's drawn footage (nobody real): what is in the clips is looked at, what
 * is seen on every line is planned and checked, the cut follows it, a fault somebody makes later is caught and put
 * right by itself, "Too fast" sticks when they say Always, and a missing screen recording goes on its words.
 */
const SAMPLE = fileURLToPath(new URL("../public/sample/", import.meta.url));
const FILES = ["talking-head.mp4", "broll-battery.mp4", "broll-screen.mp4", "broll-street.mp4"].map((name) => join(SAMPLE, name));
const LINES = ["The camera has a very bright screen that you can read outside.", "The battery lasts for about nine hours of normal recording.", "The microphone picks up my voice, clearly even next to a busy road."];
const SHOWN = { pictures: [
  { id: "1a", shows: "a drawn person talking at a desk", size: "medium", speaker: true, head: "good" },
  { id: "2a", shows: "a battery with a green level", size: "close", speaker: false, x: 0.5, y: 0.5, part: 0.6 },
  { id: "3a", shows: "a bright camera screen outside", size: "close", speaker: false, x: 0.5, y: 0.5, part: 0.6 },
  { id: "4a", shows: "a busy road with cars", size: "wide", speaker: false, x: 0.5, y: 0.5, part: 0.9 },
] };
const MISSING = [{ line: "l2", what: "a screen recording of the battery page", words: "about nine hours", kind: "screen" }];
/** Words nobody says, and the speaker under other words: neither can be built. */
const WRONG = { lines: [{ line: "l1", pictures: [{ words: "in the bright sun", clip: "c3", at: 0 }] }, { line: "l2", pictures: [] }, { line: "l3", pictures: [{ words: "my voice", clip: "c1", at: 2 }] }], missing: [] };
const RIGHT = { lines: [{ line: "l1", pictures: [{ words: "a very bright screen", clip: "c3", at: 0, why: "it is the screen" }], framing: "medium" }, { line: "l2", pictures: [], framing: "close" }, { line: "l3", pictures: [{ words: "next to a busy road", clip: "c4", at: 0, why: "the road" }], framing: "medium" }], missing: MISSING };
const say = (value: unknown) => [`say ${JSON.stringify(value)}`];
const PLAYBOOK = [
  { blind: true, match: "^The pictures: ", commands: say(SHOWN) },
  { blind: true, match: "Your first plan had these problems", commands: say(RIGHT) },
  { blind: true, match: "This is still wrong", commands: say(RIGHT) },
  { blind: true, match: "You like it slow", commands: say(RIGHT) },
  { blind: true, match: "^The script, ", commands: say(WRONG) },
  { match: "Cobble measured the cut after your change[\\s\\S]*Another", commands: ["sleep 90000", "say Nobody waits for this."] },
  { match: "(^|Now:\\n)one more title$", commands: ['call make_clip {"template":"title-card","settings":{"text":"Another one that keeps on going for a very long time"},"start":0.3,"duration":1}', "say There's another."] },
  { match: "(^|Now:\\n)are you there$", commands: ["say I'm here."] },
  { match: "Cobble measured the cut after your change", commands: ["call make_templates {}", 'call edit_made_clip {"id":"$madeId","remove":true}', "say The title was gone before anyone could read it, so I took it out."] },
  { match: "(^|Now:\\n)put a title on it$", commands: ['call make_clip {"template":"title-card","settings":{"text":"This one keeps on going for a very long time"},"start":0.3,"duration":1}', "say There's a title now."] },
  { match: "(^|Now:\\n)too fast$", commands: ['call ask_to_keep {"about":"slower"}', "say Slower now."] },
];

const project = <T>(page: Page, read: string) => page.evaluate(async (body) => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  return new Function("project", `return (${body})`)(useProjectStore.getState().project);
}, read) as Promise<T>;
interface Seen { name: string; part: string; line: string; start: number; end: number; keys: number; volume: number; framed: boolean }
const clips = (page: Page) => project<Seen[]>(page, `project.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ name: project.mediaLibrary.items.find((item) => item.id === clip.mediaId)?.name, part: clip.metadata?.planPart, line: clip.metadata?.planLineId, start: clip.startTime, end: clip.startTime + clip.duration, keys: (clip.keyframes ?? []).length, volume: clip.volume, framed: Boolean(clip.metadata?.planFramed) })))`);
/** The seconds words of the cut are said at. */
const saidAt = (page: Page, phrase: string) => page.evaluate(async (wanted) => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const { cutWords } = await import("/src/agent-bridge/style-cut.ts" as string);
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]/g, "");
  const words = cutWords(useProjectStore.getState().project) as Array<{ text: string; start: number; end: number }>;
  const parts = plain(wanted).split(" ");
  const at = words.findIndex((_, i) => parts.every((part, k) => plain(words[i + k]?.text ?? "") === part));
  return at < 0 ? null : { start: words[at].start, end: words[at + parts.length - 1].end };
}, phrase);

async function makeCut(page: Page) {
  const port = await home(page);
  const setup = await connect(page, port, [], PLAYBOOK);
  // The sample's own words, so nothing is transcribed here.
  await page.evaluate(async () => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const cues = await (await fetch("/sample/talking-head.words.json")).json();
    const store = getSourceTranscriptStore();
    store.setState({ transcribe: async (item: { id: string; name: string }) => store.getState().adopt(item, item.name === "talking-head.mp4" ? cues : [], "whisper.cpp") });
  });
  await page.getByTestId("home-files").setInputFiles(FILES);
  await expect(page.getByTestId("nv-clip")).toHaveCount(4, { timeout: 120_000 });
  await page.getByTestId("nv-paste").fill(["COBBLE PLAN", ...LINES.map((text, i) => `${i ? i : "HOOK"} | "${text}" | face-full`)].join("\n"));
  await expect(page.getByTestId("nv-continue")).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId("nv-continue").click();
  await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("plan-counts")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("plan-make-cut").click();
  // Any question the build asks is answered with its own suggestion.
  await expect.poll(async () => {
    const question = page.getByTestId("cut-question");
    if (await question.isVisible().catch(() => false)) await question.locator("button[data-primary]").first().click().catch(() => undefined);
    return page.getByTestId("cut-open").isVisible();
  }, { timeout: 180_000, intervals: [400] }).toBe(true);
  return setup;
}
const openCut = async (page: Page) => {
  await page.getByTestId("cut-open").click();
  await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
};
const send = async (page: Page, words: string) => {
  const box = page.getByTestId("agent-panel").getByTestId("agent-panel-input");
  await box.fill(words);
  await box.press("Enter");
};
const cards = (page: Page) => page.evaluate(async () => {
  const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
  return usePanel.getState().cards.map((card: { state: string; auto?: boolean }) => ({ state: card.state, auto: Boolean(card.auto) })) as Array<{ state: string; auto: boolean }>;
});

test("clips, a shot log, a plan that is checked, a cut that follows it, and a later fault put right by itself", async ({ page }) => {
  test.setTimeout(420_000);
  const setup = await makeCut(page);
  try {
    const asked = jsonLines(setup.log).filter((entry) => entry.blind);
    // One look at the clips; then a plan, and the same one again with what was wrong with it.
    expect(asked.filter((entry) => entry.prompt.startsWith("The pictures:"))).toHaveLength(1);
    const again = asked.find((entry) => entry.prompt.includes("Your first plan had these problems"))!;
    expect(again.prompt).toContain("“in the bright sun” isn't in the line");
    expect(again.prompt).toContain("somebody talking to the camera");
    expect(again.prompt).toContain("a battery with a green level");
    // The cut is what the second plan said: each picture muted, on its own words.
    const seen = await clips(page);
    const visuals = seen.filter((clip) => clip.part === "visual").sort((a, b) => a.start - b.start);
    expect(visuals.map((clip) => clip.name)).toEqual(["broll-screen.mp4", "broll-street.mp4"]);
    for (const [clip, phrase] of [[visuals[0], "a very bright screen"], [visuals[1], "next to a busy road"]] as const) {
      const words = (await saidAt(page, phrase))!;
      expect(clip.volume).toBe(0);
      expect(clip.start).toBeLessThanOrEqual(words.start + 0.05);
      expect(clip.start).toBeGreaterThan(words.start - 0.4);
      expect(clip.end).toBeGreaterThanOrEqual(words.end - 0.05);
    }
    expect(seen.filter((clip) => clip.part === "speech").some((clip) => clip.framed)).toBe(true);

    await openCut(page);
    await expect(page.getByTestId("small-ask")).toContainText("Got a screen recording of the battery page?");
    await page.getByTestId("small-ask-skip").click();
    await expect(page.getByTestId("small-ask")).toHaveCount(0);
    // A title that is gone before it can be read, over captions that say something else.
    await send(page, "put a title on it");
    await expect.poll(async () => (await cards(page)).filter((card) => card.auto && card.state === "done").length, { timeout: 120_000 }).toBe(1);
    await expect(page.getByTestId("agent-panel")).toContainText("I looked at it again and I'm putting it right.");
    const told = jsonLines(setup.log).filter((entry) => !entry.blind).map((entry) => entry.prompt).find((prompt) => prompt.includes("Cobble measured the cut after your change"))!;
    expect(told).toMatch(/still|read/);
    expect(await project<number>(page, "(project.codeOverlays ?? []).length")).toBe(0);
    // It is right now, so nobody is asked again.
    await page.waitForTimeout(4_000);
    expect((await cards(page)).filter((card) => card.auto)).toHaveLength(1);
    // What somebody says while Cobble takes its own second look isn't kept waiting: the look stops and theirs goes.
    await send(page, "one more title");
    await expect.poll(async () => (await cards(page)).at(-1), { timeout: 60_000 }).toEqual({ state: "running", auto: true });
    await send(page, "are you there");
    await expect(page.getByTestId("agent-panel")).toContainText("I'm here.", { timeout: 20_000 });
    expect((await cards(page)).slice(-2)).toEqual([{ state: "stopped", auto: true }, { state: "done", auto: false }]);
  } finally {
    await setup.companion.close();
  }
});

test("Too fast, Always: a line in their style that the next cut follows and that can be deleted", async ({ page }) => {
  test.setTimeout(420_000);
  const setup = await makeCut(page);
  try {
    await openCut(page);
    await page.getByTestId("small-ask-skip").click();
    const longest = () => page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { tasteForNow } = await import("/src/services/style/taste-lines.ts" as string);
      const taste = tasteForNow({ id: "the next video", videoPlan: undefined });
      const speech = useProjectStore.getState().project.timeline.tracks.flatMap((track: { clips: Array<{ metadata?: Record<string, unknown>; keyframes?: unknown[] }> }) => track.clips).filter((clip: { metadata?: Record<string, unknown> }) => clip.metadata?.planPart === "speech");
      return { stillShot: taste.stillShot as number | undefined, pushes: speech.filter((clip: { keyframes?: unknown[] }) => clip.keyframes?.length).length as number, shots: speech.length as number };
    });
    const before = await longest();
    expect(before.stillShot).toBeUndefined();
    await send(page, "too fast");
    await expect(page.getByTestId("small-ask")).toContainText("Do that every time?", { timeout: 60_000 });
    await page.getByTestId("small-ask-always").click();
    await expect(page.getByTestId("small-ask-done")).toContainText("You like it slow");
    expect((await longest()).stillShot).toBe(5.5);
    // The next cut is made with it: Claude is told, and the pictures change less.
    const outcome = await page.evaluate(async () => (await import("/src/video-plan/plan-build-apply.ts" as string)).runCutBuild({ track: false }));
    expect(outcome).toMatchObject({ ok: true });
    expect(jsonLines(setup.log).some((entry) => entry.blind && entry.prompt.includes("Always: You like it slow"))).toBe(true);
    const after = await longest();
    expect(after.pushes + after.shots).toBeLessThanOrEqual(before.pushes + before.shots);
    // Read and deleted where the rest of their style is.
    await page.evaluate(() => { location.hash = "#/home"; });
    await page.getByTestId("profile-menu").click();
    await page.getByTestId("menu-settings").click();
    await page.getByTestId("settings-knows").click();
    await expect(page.getByTestId("knows-screen")).toContainText("You like it slow");
  } finally {
    await setup.companion.close();
  }
});

test("a missing screen recording is added from the question and goes on its words", async ({ page }) => {
  test.setTimeout(420_000);
  const dir = mkdtempSync(join(tmpdir(), "p31-"));
  const recording = join(dir, "my recording.mp4");
  copyFileSync(FILES[1], recording);
  const setup = await makeCut(page);
  try {
    await expect(page.getByTestId("small-ask")).toContainText("Got a screen recording of the battery page?");
    await openCut(page);
    await page.getByTestId("small-ask-file").setInputFiles(recording);
    await expect(page.getByTestId("small-ask-done")).toContainText("It's in the video.", { timeout: 90_000 });
    await expect(page.getByTestId("small-ask")).toHaveCount(0);
    const words = (await saidAt(page, "about nine hours"))!;
    const [added, ...rest] = (await clips(page)).filter((clip) => clip.name === "my recording.mp4");
    expect(rest).toEqual([]);
    expect(added.volume).toBe(0);
    expect(added.start).toBeGreaterThan(words.start - 0.4);
    expect(added.start).toBeLessThanOrEqual(words.start + 0.05);
    expect(added.end).toBeGreaterThanOrEqual(words.end - 0.05);
    // The other lines' pictures are where they were.
    expect((await clips(page)).filter((clip) => clip.part === "visual").map((clip) => clip.name).sort()).toEqual(["broll-screen.mp4", "broll-street.mp4", "my recording.mp4"]);
  } finally {
    await setup.companion.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A stranger asked for the B-roll to go and lost 18 of 21 captions with it: a shot of a blackboard has its own words too. */
test("taking a silent shot out leaves the speaker's captions, even when the shot has words of its own", async ({ page }) => {
  test.setTimeout(300_000);
  const shoot = makeShoot();
  try {
    await openShoot(page, shoot);
    await buildCut(page);
    const seen = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      const { handleTool } = await import("/src/agent-bridge/session.ts" as string);
      const project = () => useProjectStore.getState().project;
      type Clip = { id: string; mediaId: string; volume?: number; startTime: number; duration: number; metadata?: { planPart?: string } };
      const silent = (project().timeline.tracks.flatMap((track: { clips: Clip[] }) => track.clips) as Clip[]).filter((clip) => clip.volume === 0);
      const words = Array.from({ length: 60 }, (_, i) => ({ text: "word", start: i / 2, end: i / 2 + 0.4 }));
      for (const { mediaId } of silent) getSourceTranscriptStore().setState((state: { entries: object }) => ({ entries: { ...state.entries, [mediaId]: { status: "ready", mediaHash: "test", transcript: { words } } } }));
      const cues = () => (project().timeline.subtitles as Array<{ text: string; startTime: number }>).map((cue) => `${cue.startTime.toFixed(2)} ${cue.text}`);
      const before = cues();
      const { text, isError } = await handleTool("edit_delete", { clipIds: silent.map((clip) => clip.id) });
      return { silent: silent.length, before, after: cues(), text, isError: Boolean(isError) };
    });
    expect(seen.isError, seen.text).toBe(false);
    expect(seen.silent).toBeGreaterThan(0);
    expect(seen.before.length).toBeGreaterThan(5);
    expect(seen.after).toEqual(seen.before);
  } finally {
    rmSync(shoot.dir, { recursive: true, force: true });
  }
});
