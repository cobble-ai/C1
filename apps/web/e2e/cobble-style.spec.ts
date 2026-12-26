import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion, type Companion } from "./cobble-bridge";
import { openBlank } from "./home-doors";

/**
 * "Find my style" (prompt 8, part 5). Two eval shoots, two different styles applied through the agent's own tools to
 * copies of the same first cut: the two cuts must differ in exactly the values the styles differ in, and in nothing
 * else. The style is saved with the browser's other Cobble data, shown in plain words, and each value can be edited by
 * hand. A finished video is read for its style in the browser.
 */
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const work = `${repo}eval/runs/p8/style/`;
const shoots = `${work}shoots/`;

interface Piece { kind: "speech" | "silence"; line?: string; attempt?: string; text?: string; start: number; end: number }
interface Key { lines: Array<{ id: string; keeper: string }> }

function makeShoot(id: string): { video: string; pieces: Piece[]; key: Key } {
  const out = `${shoots}${id}/`;
  if (!existsSync(`${out}manifest.json`)) execFileSync("node", [`${repo}eval/make-shoots.mjs`, shoots], { stdio: "ignore", timeout: 240_000 });
  const video = `${out}talking-head.mp4`;
  if (!existsSync(video)) {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x303030:s=640x360:r=30", "-i", `${out}talking-head.wav`, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", video]);
  }
  const manifest = JSON.parse(readFileSync(`${out}manifest.json`, "utf8")) as { pieces: Piece[] };
  const key = JSON.parse(readFileSync(`${repo}eval/shoots/${id}.json`, "utf8")) as Key;
  return { video, pieces: manifest.pieces, key };
}

/** What transcribing the shoot would give: each spoken piece's words spread over the piece by their length. */
function wordsOf(pieces: Piece[]) {
  return pieces.filter((piece) => piece.kind === "speech").flatMap((piece) => {
    const tokens = piece.text!.split(/\s+/).filter(Boolean);
    const weights = tokens.map((token) => token.length + 1);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const from = piece.start + 0.05;
    const span = piece.end - piece.start - 0.1;
    let at = from;
    return tokens.map((text, index) => {
      const start = at;
      at += (span * weights[index]) / total;
      return { text, start, end: at - 0.02 };
    });
  });
}

/** The first cut: each line's keeper with the silence on either side of it, so the pauses between lines are real. */
function keeperRanges(pieces: Piece[], key: Key) {
  return key.lines.map((line) => {
    const at = pieces.findIndex((piece) => piece.attempt === line.keeper);
    const before = pieces[at - 1]?.kind === "silence" ? pieces[at - 1].start : pieces[at].start;
    const after = pieces[at + 1]?.kind === "silence" ? pieces[at + 1].end : pieces[at].end;
    return { start: before, end: after };
  });
}

async function start(page: Page, video: string, words: ReturnType<typeof wordsOf>): Promise<Companion> {
  const port = await freePort();
  await openEditor(page, video, `/?bridgePort=${port}`);
  await page.evaluate(async (list) => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items[0];
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words: list } } } });
  }, words);
  const companion = await startCompanion(page, port);
  await expectPaired(page);
  return companion;
}

interface CutRead {
  words: Array<{ text: string; start: number; end: number }>;
  cues: Array<{ text: string; count: number; style: Record<string, unknown> }>;
  clips: Array<{ media: string; inPoint: number; outPoint: number; start: number; duration: number }>;
  rest: string;
  seconds: number;
}

/** Everything of a version that a viewer or an export could see, split into the parts the styles are meant to change and the rest. */
const cutOf = (page: Page, id: string): Promise<CutRead> => page.evaluate(async (versionId) => {
  const { projectOfVersion } = await import("/src/agent-bridge/version-timeline.ts" as string);
  const { placedTranscriptWords } = await import("/src/agent-bridge/placed-words.ts" as string);
  const project = projectOfVersion(versionId);
  const cues = (project.timeline.subtitles ?? []) as Array<{ text: string; style?: Record<string, unknown>; words?: Array<{ text: string; startTime: number; endTime: number }> }>;
  const clips = project.timeline.tracks.flatMap((track: { clips: Array<{ mediaId: string; inPoint: number; outPoint: number; startTime: number; duration: number }> }) =>
    track.clips.map((clip) => ({ media: clip.mediaId, inPoint: clip.inPoint, outPoint: clip.outPoint, start: clip.startTime, duration: clip.duration })));
  const { mediaLibrary: _media, modifiedAt: _modified, cutVersions: _cuts, timeline, ...others } = project;
  const { tracks, subtitles: _subtitles, duration: _duration, ...timelineRest } = timeline;
  const rest = JSON.stringify({ others, timelineRest, tracks: tracks.map((track: { id: string; type: string; name: string }) => [track.id, track.type, track.name]) });
  return {
    // The words as they stand: the captions' words, or the transcript's words inside the clips when there are no captions yet.
    words: cues.some((cue) => cue.words?.length)
      ? cues.flatMap((cue) => (cue.words ?? []).map((word) => ({ text: word.text, start: word.startTime, end: word.endTime })))
      : (placedTranscriptWords(project) as Array<{ text: string; start: number; end: number }>).sort((x, y) => x.start - y.start),
    cues: cues.map((cue) => ({ text: cue.text, count: (cue.words ?? []).length, style: cue.style ?? {} })),
    clips,
    rest,
    seconds: Math.max(0, ...clips.map((clip: { start: number; duration: number }) => clip.start + clip.duration)),
  };
}, id);

const gaps = (words: CutRead["words"]) => words.slice(1).map((word, index) => word.start - words[index].end);
const round = (value: number) => Math.round(value * 1000) / 1000;

const STYLE_A = { name: "Style A", wordsPerCaption: 2, captionWeight: "bold", captionColor: "#ffffff", captionEdge: "shadow", pauseSeconds: 0.3 };
const STYLE_B = { name: "Style B", wordsPerCaption: 4, captionWeight: "regular", captionColor: "#ffe600", captionEdge: "shadow", pauseSeconds: 0.8 };

for (const shootId of ["retakes", "kettle"] as const) {
  test(`two styles on the ${shootId} shoot: the cuts differ in the styles' values and nothing else`, async ({ page }) => {
    test.setTimeout(300_000);
    mkdirSync(shoots, { recursive: true });
    const { video, pieces, key } = makeShoot(shootId);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const companion = await start(page, video, wordsOf(pieces));
    try {
      const agent = companion.mcp("style");
      // The first cut: the keepers and the silence around them. The retakes shoot also gets captions the usual way first, so
      // its styles regroup captions that exist; on the kettle shoot the style makes them.
      expect(await agent.call("edit_keep", { ranges: keeperRanges(pieces, key) })).toMatch(/^Done/);
      if (shootId === "retakes") expect(await agent.call("edit_captions", { wordsPerCaption: 3 })).toMatch(/^Done/);
      const base = await cutOf(page, "v1");
      const baseGaps = gaps(base.words).filter((gap) => gap > 0.2);
      expect(Math.max(...baseGaps)).toBeGreaterThan(1.5);

      // No style yet: the agent is told so, and apply refuses without changing anything.
      expect(await agent.call("read_style")).toContain("No style is saved");
      expect(await agent.call("apply_style", {})).toMatch(/^Not done.*No style is set/);

      // Two different styles, saved through the agent's own tool.
      for (const style of [STYLE_A, STYLE_B]) {
        const reply = await agent.call("update_style", { ...style, active: style === STYLE_A });
        expect(reply).toMatch(/^Done\. Saved a new style/);
        expect(reply).toContain(`Style “${style.name}”`);
      }
      const read = await agent.call("read_style");
      expect(read).toContain("Style “Style A”, in use for first cuts");
      expect(read).toContain("Captions show 2 words at a time");
      expect(read).toContain("Style B");
      expect(await agent.call("update_style", { name: "Style A", captionColor: "yellow" })).toMatch(/^Not done.*six-digit hex/);
      expect(await agent.call("read_style")).toContain("Captions show 2 words at a time");

      expect(await agent.call("create_variations", { variations: [{ spec: "Style A", name: "Style A" }, { spec: "Style B", name: "Style B" }] })).toMatch(/^Done\. Created 2/);
      const mainBefore = await cutOf(page, "v1");
      expect(mainBefore).toEqual(base);

      const [a, b] = await Promise.all([
        companion.mcp("helper-a").call("apply_style", { name: "Style A", versionId: "v2" }),
        companion.mcp("helper-b").call("apply_style", { name: "Style B", versionId: "v3" }),
      ]);
      expect(a).toMatch(/^Done\. Applied “Style A”/);
      expect(b).toMatch(/^Done\. Applied “Style B”/);
      expect(await cutOf(page, "v1")).toEqual(mainBefore);
      const [cutA, cutB] = await Promise.all([cutOf(page, "v2"), cutOf(page, "v3")]);

      // Same words, in the same order, for the same length of time each: nothing was lost or reworded.
      const texts = (cut: CutRead) => cut.words.map((word) => word.text);
      expect(texts(base).length).toBeGreaterThan(20);
      expect(texts(cutA)).toEqual(texts(base));
      expect(texts(cutB)).toEqual(texts(base));
      expect(cutA.words.map((word) => round(word.end - word.start))).toEqual(base.words.map((word) => round(word.end - word.start)));
      expect(cutB.words.map((word) => round(word.end - word.start))).toEqual(base.words.map((word) => round(word.end - word.start)));

      // The pauses: each gap is as long as it was, or the style's, whichever is shorter. Nothing is made longer.
      const baseAll = gaps(base.words);
      for (const [cut, style] of [[cutA, STYLE_A], [cutB, STYLE_B]] as const) {
        const now = gaps(cut.words);
        expect(now).toHaveLength(baseAll.length);
        now.forEach((gap, index) => {
          const was = baseAll[index];
          const expected = was > style.pauseSeconds + 0.02 ? style.pauseSeconds : was;
          expect(round(gap), `gap ${index} of ${style.name} (was ${round(was)})`).toBeCloseTo(expected, 2);
        });
      }
      const long = baseAll.filter((gap) => gap > STYLE_B.pauseSeconds + 0.02).length;
      expect(long).toBeGreaterThanOrEqual(1);
      // The footage kept is the same footage: the two cuts differ in length by exactly what their pauses differ by.
      const cutBy = (style: typeof STYLE_A) => baseAll.reduce((sum, gap) => sum + (gap > style.pauseSeconds + 0.02 ? gap - style.pauseSeconds : 0), 0);
      expect(round(base.seconds - cutA.seconds)).toBeCloseTo(round(cutBy(STYLE_A)), 2);
      expect(round(base.seconds - cutB.seconds)).toBeCloseTo(round(cutBy(STYLE_B)), 2);
      expect(cutA.seconds).toBeLessThan(cutB.seconds);

      // Captions: A has at most two words, B at most four, and each uses its own words.
      const counts = (cut: CutRead) => cut.cues.map((cue) => cue.count);
      expect(Math.max(...counts(cutA))).toBe(2);
      expect(Math.max(...counts(cutB))).toBe(4);
      expect(counts(cutA).reduce((x, y) => x + y, 0)).toBe(base.words.length);
      expect(counts(cutB).reduce((x, y) => x + y, 0)).toBe(base.words.length);
      expect(cutA.cues.length).toBeGreaterThan(cutB.cues.length);

      // The look: A is bold white, B regular yellow, and the two looks differ in exactly those two values.
      const styleOf = (cut: CutRead) => {
        const first = JSON.stringify(cut.cues[0].style);
        expect(cut.cues.every((cue) => JSON.stringify(cue.style) === first), "one look on every caption").toBe(true);
        return cut.cues[0].style;
      };
      const lookA = styleOf(cutA);
      const lookB = styleOf(cutB);
      expect(lookA).toMatchObject({ fontWeight: "bold", color: "#ffffff" });
      expect(lookB).toMatchObject({ fontWeight: "normal", color: "#ffe600" });
      const { fontWeight: _wa, color: _ca, ...sameA } = lookA;
      const { fontWeight: _wb, color: _cb, ...sameB } = lookB;
      expect(sameA).toEqual(sameB);

      // Everything else: tracks, titles, overlays, settings, and the media are the same in all three.
      expect(cutA.rest).toBe(base.rest);
      expect(cutB.rest).toBe(base.rest);
      expect(new Set(cutA.clips.map((clip) => clip.media))).toEqual(new Set(base.clips.map((clip) => clip.media)));

      // One call is one undo: undoing the style brings the version back to what it was.
      expect(await companion.mcp("undo-a").call("undo", { versionId: "v2" })).toMatch(/^Done/);
      const undone = await cutOf(page, "v2");
      expect(undone.words).toEqual(base.words);
      expect(undone.cues.map((cue) => cue.text)).toEqual(base.cues.map((cue) => cue.text));
      expect(await cutOf(page, "v3")).toEqual(cutB);

      writeFileSync(`${work}${shootId}-proof.json`, JSON.stringify({
        shoot: shootId,
        baseSeconds: base.seconds, styleA: { ...STYLE_A, seconds: cutA.seconds, captions: cutA.cues.length, look: lookA }, styleB: { ...STYLE_B, seconds: cutB.seconds, captions: cutB.cues.length, look: lookB },
        pausesOver08: long,
      }, null, 2));
      expect(errors).toEqual([]);
    } finally {
      await companion.close();
    }
  });
}

test("the agent follows a saved style: it applies it, remembers the first cut, and refines the style from hand edits", async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(shoots, { recursive: true });
  const { video, pieces, key } = makeShoot("retakes");
  const companion = await start(page, video, wordsOf(pieces));
  try {
    const agent = companion.mcp("refine");
    expect(await agent.call("edit_keep", { ranges: keeperRanges(pieces, key) })).toMatch(/^Done/);
    // Nothing was marked yet, so there is nothing to refine from.
    expect(await agent.call("update_style", { name: "Mine", wordsPerCaption: 2, pauseSeconds: 0.4, captionColor: "#ffffff", active: true })).toMatch(/^Done\. Saved/);
    expect(await agent.call("update_style", { refine: true })).toMatch(/^Not done.*no first cut/);
    expect(await agent.call("apply_style", {})).toMatch(/^Done\. Applied “Mine”.*Remembered this cut/);
    // The person has not touched it: nothing to take in.
    expect(await agent.call("update_style", { refine: true })).toMatch(/^Done\. You have not changed anything by hand/);

    // The person edits the cut by hand, in the editor: three words a caption, a bigger yellow caption, a pause opened up again.
    await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const store = useProjectStore.getState();
      const cues = store.project.timeline.subtitles as Array<{ text: string; startTime: number; endTime: number; words: Array<{ text: string; startTime: number; endTime: number }>; style: Record<string, unknown> }>;
      const words = cues.flatMap((cue) => cue.words);
      const merged: typeof cues = [];
      for (let at = 0; at < words.length; at += 3) {
        const slice = words.slice(at, at + 3);
        merged.push({ ...cues[0], id: `hand-${at}`, text: slice.map((word) => word.text).join(" "), startTime: slice[0].startTime, endTime: slice[slice.length - 1].endTime, words: slice, style: { ...cues[0].style, color: "#ffe600", fontSize: 27 } } as never);
      }
      await store.executeAction({ type: "subtitle/setAll", id: crypto.randomUUID(), timestamp: Date.now(), params: { subtitles: merged } });
    });
    const refined = await agent.call("update_style", { refine: true });
    expect(refined).toMatch(/^Done\. Refined from your edits since the first cut:/);
    expect(refined).toContain("Words in a caption 2 became 3");
    expect(refined).toContain("Caption colour white (#ffffff) became yellow (#ffe600)");
    expect(refined).toMatch(/Caption size \d+(\.\d+)?% of the height became 7\.5% of the height/);
    expect(refined.split("\n")[0]).not.toContain("Longest pause");
    // The style keeps what the person did not change, and says where the changed values came from.
    const read = await agent.call("read_style");
    expect(read).toContain("Captions show 3 words at a time");
    expect(read).toContain("Words in a caption: 3 (from your edits)");
    expect(read).toContain("Longest pause: 0.4 s (set by you)");
    // And it is the new starting point: refining again finds nothing new.
    expect(await agent.call("update_style", { refine: true })).toMatch(/You have not changed anything by hand/);
  } finally {
    await companion.close();
  }
});

test("a style is saved with the browser's Cobble data, said in plain words, and every value can be edited by hand", async ({ page }) => {
  test.setTimeout(180_000);
  mkdirSync(shoots, { recursive: true });
  const { video, pieces } = makeShoot("retakes");
  const companion = await start(page, video, wordsOf(pieces));
  try {
    const agent = companion.mcp("view");
    expect(await agent.call("update_style", { name: "Founder", wordsPerCaption: 2, captionColor: "#ffffff", pauseSeconds: 0.3, hook: "question", active: true })).toMatch(/^Done\. Saved/);
    await page.getByTestId("open-style").click();
    const view = page.getByTestId("style-view");
    await expect(view).toBeVisible();
    await expect(view.getByTestId("style-name")).toHaveValue("Founder");
    await expect(view.getByTestId("style-words")).toContainText("Captions show 2 words at a time.");
    await expect(view.getByTestId("style-words")).toContainText("Pauses are kept to 0.3 s at most.");
    // The first three lines say it; the rest, and every value, are behind Change it.
    await expect(view.getByTestId("style-words").locator("li")).toHaveCount(3);
    await view.getByTestId("style-edit").click();
    await expect(view.getByTestId("style-words")).toContainText("It opens with a question.");
    await expect(view.getByTestId("style-overlaysPerMinute")).toHaveAttribute("placeholder", "not detected");
    await expect(view.getByTestId("style-hook-basis")).toHaveText("set by you");
    await expect(view.getByTestId("style-captionSize-basis")).toHaveText("assumed");

    // Edit by hand: a number, a choice, a colour, and a value that is refused with a reason.
    await view.getByTestId("style-wordsPerCaption").fill("4");
    await view.getByTestId("style-wordsPerCaption").blur();
    await view.getByTestId("style-captionWeight").selectOption("regular");
    await view.getByTestId("style-captionColor").fill("#ffe600");
    await view.getByTestId("style-captionColor").blur();
    await view.getByTestId("style-hook").selectOption("number");
    await view.getByTestId("style-pauseSeconds").fill("0.05");
    await view.getByTestId("style-pauseSeconds").blur();
    await expect(view.getByRole("alert")).toContainText("from 0.15 to 3");
    await view.getByTestId("style-pauseSeconds").fill("0.8");
    await view.getByTestId("style-pauseSeconds").blur();
    await expect(view.getByRole("alert")).toHaveCount(0);
    await expect(view.getByTestId("style-words")).toContainText("Captions show 4 words at a time.");
    await expect(view.getByTestId("style-words")).toContainText("regular yellow text");
    await expect(view.getByTestId("style-words")).toContainText("Pauses are kept to 0.8 s at most.");
    await expect(view.getByTestId("style-words")).toContainText("It opens with a number.");
    await expect(view.getByTestId("style-wordsPerCaption-basis")).toHaveText("set by you");

    // The agent reads what the person typed, and the saved copy is in the browser's storage.
    const read = await agent.call("read_style");
    expect(read).toContain("Captions show 4 words at a time");
    expect(read).toContain("regular yellow text");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-styles") ?? "{}"));
    expect(saved.state.styles).toHaveLength(1);
    expect(saved.state.styles[0].values).toMatchObject({ wordsPerCaption: 4, captionWeight: "regular", captionColor: "#ffe600", pauseSeconds: 0.8, hook: "number" });
    expect(saved.state.activeId).toBe(saved.state.styles[0].id);

    // Apply it, edit by hand, and refine from the view.
    expect(await agent.call("apply_style", {})).toMatch(/^Done\. Applied “Founder”/);
    await view.getByTestId("refine-style").click();
    await expect(view.getByTestId("style-message")).toContainText("You have not changed anything by hand");
    await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const store = useProjectStore.getState();
      const cues = store.project.timeline.subtitles as Array<{ words: Array<{ text: string; startTime: number; endTime: number }>; style: Record<string, unknown> }>;
      const words = cues.flatMap((cue) => cue.words);
      const merged = [] as unknown[];
      for (let at = 0; at < words.length; at += 2) {
        const slice = words.slice(at, at + 2);
        merged.push({ ...cues[0], id: `hand-${at}`, text: slice.map((word) => word.text).join(" "), startTime: slice[0].startTime, endTime: slice[slice.length - 1].endTime, words: slice });
      }
      await store.executeAction({ type: "subtitle/setAll", id: crypto.randomUUID(), timestamp: Date.now(), params: { subtitles: merged } });
    });
    await view.getByTestId("refine-style").click();
    await expect(view.getByTestId("style-changes")).toContainText(/Words in a caption: \d became 2/);
    await expect(view.getByTestId("style-wordsPerCaption")).toHaveValue("2");
    await expect(view.getByTestId("style-wordsPerCaption-basis")).toHaveText("from your edits");
    await page.screenshot({ path: `${work}style-view.png` });
    await page.keyboard.press("Escape");
    await expect(view).toBeHidden();
  } finally {
    await companion.close();
  }
});

/** A short finished video: grey shots with two stretches of other footage, and bold white captions with a shadow at the bottom, three words each. */
function makeFinishedVideo(file: string): { words: Array<{ text: string; start: number; end: number }> } {
  const filters: string[] = [];
  const box = (x: number, y: number, w: number, h: number, colour: string, from: number, to: number) =>
    filters.push(`drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${colour}:t=fill:enable='between(t,${from},${to})'`);
  box(0, 0, 640, 360, "0x2050a0", 6, 9);
  box(0, 0, 640, 360, "0xc07020", 16, 18);
  const words: Array<{ text: string; start: number; end: number }> = [];
  const phrases = ["Why is this", "so slow today", "I will show", "you the fix", "it takes two", "small steps now", "first we cut", "then we trim", "next add some", "captions that read", "and then we", "export it all"];
  phrases.forEach((phrase, index) => {
    const from = 0.5 + index * 1.5;
    const to = from + 1.4;
    const letters = 10 + (index % 3) * 3;
    const x0 = 40 + (index % 4) * 70;
    for (let n = 0; n < letters; n += 1) box(x0 + n * 8 + 2, 296, 4, 18, "0x0f0f0f", from, to);
    for (let n = 0; n < letters; n += 1) box(x0 + n * 8, 294, 4, 18, "0xffffff", from, to);
    phrase.split(" ").forEach((text, at) => words.push({ text: index === 0 && at === 2 ? "this?" : text, start: from + at * 0.33, end: from + at * 0.33 + 0.28 }));
  });
  writeFileSync(`${file}.filters.txt`, filters.join(",\n"));
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x5a5a5a:s=640x360:r=25:d=20", "-/vf", `${file}.filters.txt`, "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
  return { words };
}

test("a style is found from a finished video in the browser, with what was measured and what was assumed said plainly", async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(work, { recursive: true });
  const file = `${work}finished.mp4`;
  const { words } = makeFinishedVideo(file);
  const port = await freePort();
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  await page.goto(`/?bridgePort=${port}`);
  await openBlank(page);
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });

  // The pixels and the picture changes are read here, with the words given (the speech model needs its download).
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.id = "finished-video";
    document.body.append(input);
  });
  await page.setInputFiles("#finished-video", file);
  const result = await page.evaluate(async (spoken) => {
    const { analyseVideos } = await import("/src/services/style/style-analysis.ts" as string);
    const video = (document.querySelector("#finished-video") as HTMLInputElement).files![0];
    const analysis = await analyseVideos([video], { transcribe: async () => spoken });
    return { values: analysis.values, basis: analysis.basis, notes: analysis.notes, captions: analysis.readings[0].captions, cuts: analysis.readings[0].cuts };
  }, words);
  writeFileSync(`${work}finished-analysis.json`, JSON.stringify(result, null, 2));
  expect(result.cuts).toBe(4);
  expect(result.values).toMatchObject({ captionPosition: "bottom", captionEdge: "shadow", captionWeight: "bold", wordsPerCaption: 3, hook: "question", cutsPerMinute: 12, overlaysPerMinute: null });
  expect(result.values.captionColor).toMatch(/^#f[a-f]f[a-f]f[a-f]$/);
  // Other footage is 5 s of 20 (a shot change lands on the next sampled frame, so a little less is counted).
  expect(result.values.brollShare).toBeCloseTo(0.25, 1);
  expect(result.values.pauseSeconds).toBeGreaterThan(0.4);
  expect(result.values.pauseSeconds).toBeLessThan(0.6);
  expect(result.values.captionSize).toBeGreaterThan(3.5);
  expect(result.values.captionSize).toBeLessThan(7);
  expect(result.basis).toMatchObject({ captionPosition: "measured", captionColor: "measured", pauseSeconds: "measured", cutsPerMinute: "measured", captionWeight: "estimated", captionEdge: "estimated", wordsPerCaption: "estimated", hook: "estimated", brollShare: "estimated", overlaysPerMinute: "not-detected" });
  expect(result.notes.join(" ")).toContain("Graphics on screen are not detected");

  // Through the view, with no speech model: what needs words is assumed, and the view says so.
  await page.getByTestId("open-style").click();
  const view = page.getByTestId("style-view");
  await view.getByTestId("style-files").setInputFiles(file);
  await view.getByTestId("find-my-style").click();
  await expect(view.getByTestId("style-message")).toContainText("Found your style in 1 video", { timeout: 200_000 });
  await expect(view.getByTestId("style-notes")).toContainText("Graphics on screen are not detected");
  await view.getByTestId("style-edit").click();
  await expect(view.getByTestId("style-cutsPerMinute")).toHaveValue("12");
  await expect(view.getByTestId("style-captionPosition")).toHaveValue("bottom");
  await expect(view.getByTestId("style-overlaysPerMinute-basis")).toHaveText("not detected");
  await page.screenshot({ path: `${work}style-found.png` });
});
