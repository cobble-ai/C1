import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { importInput, openEditor } from "./helpers";

/**
 * The Plan screen (prompt 11, part 5) on the generated plan shoot (eval/make-plan-shoot.mjs and its answer key):
 * the table shows the key's statuses, Pick one chooses with one click, an unused clip dragged onto a line goes on it,
 * lines reorder by dragging and by keyboard, editing a line's words re-matches that line only, and a reload keeps it all.
 *
 * Words come from the shoot's manifest (each spoken piece's words spread over the piece, as the eval always has)
 * and go through the transcript store's own path (`adopt`), so they are cached like a real transcript and come back
 * on reload. The on-device transcript is scored separately in eval/plan-score-run.ts.
 */
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const shoot = `${repo}eval/runs/plan-shoot/`;

interface Piece { kind: "speech" | "silence"; text?: string; start: number; end: number }
interface Key {
  plan: Array<{ id: string; role: string; text: string; layout: string; shotNote?: string }>;
  expected: Array<{ line: string; status: string; keeper: string | null; pictureStatus?: string; picture?: string }>;
  unused: string[];
  clips: Array<{ file: string }>;
}

function makeShoot(): { key: Key; manifest: { clips: Record<string, { kind: string; pieces: Piece[] }> } } {
  if (!existsSync(`${shoot}manifest.json`)) execFileSync("node", [`${repo}eval/make-plan-shoot.mjs`, shoot], { stdio: "ignore", timeout: 240_000 });
  return {
    key: JSON.parse(readFileSync(`${repo}eval/plan-shoot/key.json`, "utf8")),
    manifest: JSON.parse(readFileSync(`${shoot}manifest.json`, "utf8")),
  };
}

/** One cue per spoken piece, its words spread over the piece by their length. */
function cuesOf(pieces: Piece[]) {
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

type PlanMatch = { lineId: string; status: string; chosenBy: string; speech?: { mediaId: string; sourceIn: number; sourceOut: number }; picture?: { mediaId: string }; pictureStatus?: string };

async function planState(page: Page) {
  return page.evaluate(async () => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const { project } = useProjectStore.getState();
    const names = Object.fromEntries(project.mediaLibrary.items.map((m: { id: string; name: string }) => [m.id, m.name]));
    const vp = project.videoPlan;
    return {
      projectId: project.id as string,
      names: names as Record<string, string>,
      lines: (vp?.plan.lines ?? []).map((l: { id: string; text: string }) => ({ id: l.id, text: l.text })),
      matches: (vp?.matches ?? []) as PlanMatch[],
    };
  });
}

const rowStatuses = (page: Page) => page.getByTestId("plan-row").evaluateAll((rows) => rows.map((r) => [r.getAttribute("data-line-id"), r.getAttribute("data-status")]));
const rowOrder = (page: Page) => page.getByTestId("plan-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-line-id")));
const row = (page: Page, lineId: string) => page.locator(`[data-testid="plan-row"][data-line-id="${lineId}"]`);

async function forceSave(page: Page) {
  await page.evaluate(async () => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    await useProjectStore.getState().forceSave();
  });
}

test("the Plan screen on the generated plan shoot", async ({ page }) => {
  test.setTimeout(420_000);
  const { key, manifest } = makeShoot();
  const files = key.clips.map((c) => c.file);

  await test.step("import the shoot, its words and its plan", async () => {
    await openEditor(page, `${shoot}${files[0]}`);
    await importInput(page).setInputFiles(files.slice(1).map((f) => `${shoot}${f}`));
    for (const file of files) await page.getByLabel(`Select media ${file}`).waitFor({ timeout: 90_000 });
    const cues = Object.fromEntries(Object.entries(manifest.clips).filter(([, c]) => c.kind === "talking").map(([file, c]) => [file, cuesOf(c.pieces)]));
    await page.evaluate(async ({ cues, plan }) => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      const { planAction, runPlanActions } = await import("/src/video-plan/plan-commands.ts" as string);
      const items = useProjectStore.getState().project.mediaLibrary.items as Array<{ id: string; name: string }>;
      for (const item of items) {
        if (cues[item.name]) await getSourceTranscriptStore().getState().adopt(item, cues[item.name], "e2e-manifest");
      }
      const lines = plan.map((l) => ({ id: l.id, role: l.role, text: l.text, layout: l.layout, ...(l.shotNote ? { shotNote: l.shotNote } : {}), editedByPerson: false }));
      const result = await runPlanActions("Paste a plan", [planAction("plan/set", { plan: { id: "plan-e2e", version: 1, source: "pasted", lines, updatedAt: Date.now() } })]);
      if (!result.success) throw new Error(result.error?.message ?? "plan/set failed");
    }, { cues, plan: key.plan });
    await forceSave(page);
    const { projectId } = await planState(page);
    await page.evaluate((id) => { window.location.hash = `#/project/${id}/plan`; }, projectId);
    await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("plan-source")).toHaveText("From your paste");
  });

  await test.step("the table shows the key's statuses, pictures and unused clip", async () => {
    await expect.poll(() => rowStatuses(page), { timeout: 30_000 }).toEqual(key.expected.map((e) => [e.line, e.status]));
    const { matches, names } = await planState(page);
    for (const e of key.expected) {
      const m = matches.find((x) => x.lineId === e.line)!;
      if (e.pictureStatus) {
        expect(m.pictureStatus, e.line).toBe(e.pictureStatus);
        expect(names[m.picture!.mediaId], e.line).toBe(e.picture);
        await expect(row(page, e.line).getByTestId("plan-picture")).toHaveAttribute("data-status", e.pictureStatus);
      }
    }
    await expect(page.getByTestId("plan-unused-clip")).toHaveCount(key.unused.length);
    await expect(page.getByTestId("plan-unused")).toContainText(key.unused[0]);
    await expect(page.getByTestId("plan-counts")).toHaveText("Pick a clip for 1 line · 1 without a clip");
    await expect(page.getByTestId("plan-counts")).toHaveAttribute("data-matched", "4");
    await expect(row(page, "two").getByTestId("plan-missing")).toContainText("No clip says this");
    await expect(page.getByTestId("plan-make-cut")).toBeEnabled();
    if (process.env.PLAN_VIEW_SHOT) await page.screenshot({ path: process.env.PLAN_VIEW_SHOT });
  });

  await test.step("Pick one: both candidates side by side, the other chosen with one click", async () => {
    const choices = row(page, "one").getByTestId("plan-choice");
    await expect(choices).toHaveCount(2);
    await expect(choices.first()).toContainText("Cobble's pick");
    await choices.nth(1).click();
    await expect(row(page, "one")).toHaveAttribute("data-status", "matched");
    const { matches, names } = await planState(page);
    const one = matches.find((m) => m.lineId === "one")!;
    expect(one.chosenBy).toBe("person");
    expect(names[one.speech!.mediaId]).toBe("talk-02.mp4");
  });

  await test.step("an unused clip dragged onto a line goes on it", async () => {
    const card = page.locator(`[data-testid="plan-unused-clip"]`).first();
    await card.dragTo(row(page, "two").getByTestId("plan-clip-cell"));
    await expect(row(page, "two")).toHaveAttribute("data-status", "matched");
    await expect(page.getByTestId("plan-unused-clip")).toHaveCount(0);
    const { matches, names } = await planState(page);
    const two = matches.find((m) => m.lineId === "two")!;
    expect(names[two.speech!.mediaId]).toBe("talk-05.mp4");
    expect(two.chosenBy).toBe("person");
  });

  await test.step("dragging a line's handle sets the order; so do the arrow keys", async () => {
    await row(page, "four").getByTestId("plan-handle").dragTo(row(page, "three"));
    await expect.poll(() => rowOrder(page)).toEqual(["hook", "one", "two", "four", "three", "end"]);
    await row(page, "four").getByTestId("plan-handle").focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => rowOrder(page)).toEqual(["hook", "one", "two", "three", "four", "end"]);
    expect((await planState(page)).lines.map((l) => l.id)).toEqual(["hook", "one", "two", "three", "four", "end"]);
  });

  await test.step("editing a line's words re-matches that line only", async () => {
    const before = await planState(page);
    const end = row(page, "end").getByTestId("plan-text");
    await end.fill("Follow along and I will share the code.");
    await end.press("Enter");
    await expect.poll(async () => (await planState(page)).lines.find((l) => l.id === "end")!.text).toBe("Follow along and I will share the code.");
    await expect.poll(async () => {
      const m = (await planState(page)).matches.find((x) => x.lineId === "end")!;
      return m.speech!.sourceOut;
    }).toBeLessThan(before.matches.find((x) => x.lineId === "end")!.speech!.sourceOut);
    const after = await planState(page);
    for (const id of ["hook", "one", "two", "three", "four"]) {
      expect(after.matches.find((m) => m.lineId === id), id).toEqual(before.matches.find((m) => m.lineId === id));
    }
    await expect(row(page, "end")).toHaveAttribute("data-status", "matched");
  });

  await test.step("a reload keeps everything", async () => {
    const before = await planState(page);
    await forceSave(page);
    await page.reload();
    await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => rowOrder(page), { timeout: 30_000 }).toEqual(["hook", "one", "two", "three", "four", "end"]);
    // Cached transcripts come back and the plan re-matches to exactly what it was.
    await page.waitForTimeout(3_000);
    const after = await planState(page);
    expect(after.lines).toEqual(before.lines);
    expect(after.matches).toEqual(before.matches);
    await expect(row(page, "end").getByTestId("plan-text")).toHaveValue("Follow along and I will share the code.");
    await expect(page.getByTestId("plan-counts")).toHaveText("Every line has a clip.");
    await expect(page.getByTestId("plan-counts")).toHaveAttribute("data-matched", "6");
  });

  await test.step("Make the cut goes to the cut screen", async () => {
    await page.getByTestId("plan-make-cut").click();
    await expect.poll(() => new URL(page.url()).hash).toMatch(/#\/project\/.+\/cut$/);
  });
});
