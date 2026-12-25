import { expect, test, type Page } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { openBlank } from "./home-doors";

/**
 * Part 3, by hand, no agent (prompt 17: from the start's "Write it yourself", in Doc view, checks as notes in the margin
 * and the rules in Your style): write a 6-line script in a real browser, see the "And then" warning, reorder by dragging,
 * undo and redo, reload and find everything still there. Also the slash menu, the shot checklist, the rules, the
 * estimated length, and the inline suggestion's Tab and Esc (offered through the same handler an agent's call reaches).
 */

type Store = { getState(): Record<string, any> };
type Hook = { __openreelE2E: { project: Store } };

const LINES = [
  "Everyone says edit faster",
  "I tried three tools last week",
  "And then I found the real problem",
  "The problem is the plan",
  "So I wrote the plan first",
  "Try it and tell me what you think",
];

async function openScript(page: Page): Promise<string> {
  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await openBlank(page);
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  const id = await page.evaluate(async () => {
    const store = (window as unknown as Hook).__openreelE2E.project.getState();
    await store.forceSave();
    return store.project.id as string;
  });
  await page.evaluate((projectId) => { location.hash = `#/project/${projectId}/script`; }, id);
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("script-write-myself").click();
  await expect(page.getByTestId("script-page")).toBeVisible();
  return id;
}

const planLines = (page: Page) =>
  page.evaluate(() => {
    const plan = (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan;
    return (plan?.plan.lines ?? []).map((l: { text: string; role: string; layout: string; shotNote?: string; editedByPerson: boolean; id: string }) => ({ text: l.text, role: l.role, layout: l.layout, note: l.shotNote, mine: l.editedByPerson, id: l.id }));
  });
const texts = async (page: Page) => (await planLines(page)).map((l: { text: string }) => l.text);
const rows = (page: Page) => page.getByTestId("script-row");
const field = (page: Page, index: number) => rows(page).nth(index).getByTestId("script-text");

async function typeScript(page: Page) {
  await page.getByTestId("script-text").first().click();
  await page.keyboard.type(LINES[0]);
  for (const line of LINES.slice(1)) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(line);
  }
  await expect.poll(async () => (await texts(page)).length, { timeout: 15_000 }).toBe(6);
  // Words reach the plan a moment after typing stops.
  await expect.poll(async () => texts(page), { timeout: 10_000 }).toEqual(LINES);
}

test.describe("Script, by hand, no agent", () => {
  test("write 6 lines, warn on And then, drag, undo, redo, reload", async ({ page }) => {
    test.setTimeout(240_000);
    const id = await openScript(page);

    // No agent: Doc view, no check panel, no words-a-second in the header (it is in Your style).
    await expect(page.getByTestId("script-check")).toHaveCount(0);
    await expect(page.getByTestId("script-rate")).toHaveCount(0);

    await typeScript(page);
    await expect(rows(page)).toHaveCount(6);
    const labels = await rows(page).getByTestId("script-label").allTextContents();
    expect(labels).toEqual(["Hook", "1", "2", "3", "4", "5"]);
    const lines = await planLines(page);
    expect(lines[0].role).toBe("hook");
    expect(lines.every((l: { mine: boolean }) => l.mine)).toBe(true);

    // The "And then" check is one note in the margin beside line 2 (the third row), with its line underlined.
    const warning = page.getByTestId("script-margin-note").filter({ hasText: "and then" });
    await expect(warning).toHaveCount(1);
    await expect(warning).toHaveAttribute("data-line-id", lines[2].id);
    await expect(rows(page).nth(2)).toHaveAttribute("data-warn", "true");
    // No agent, so no fix link.
    await expect(warning.getByTestId("script-fix")).toHaveCount(0);
    // "three" is the one spoken number: under the limit of 2.
    await expect(page.getByTestId("script-margin-note").filter({ hasText: "numbers" })).toHaveCount(0);

    // Reorder by dragging line 4 (index 4) to the top of the lines, below the hook.
    const before = await texts(page);
    const handle = rows(page).nth(4).getByTestId("script-handle");
    const target = rows(page).nth(1);
    const hb = (await handle.boundingBox())!;
    const tb = (await target.boundingBox())!;
    await rows(page).nth(4).hover();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2, hb.y - 20, { steps: 4 });
    await page.mouse.move(hb.x + hb.width / 2, tb.y + 4, { steps: 8 });
    await page.mouse.up();
    const moved = [before[0], before[4], before[1], before[2], before[3], before[5]];
    await expect.poll(async () => texts(page)).toEqual(moved);
    await expect(rows(page).nth(0).getByTestId("script-label")).toHaveText("Hook");

    // Undo puts the order back; redo moves it again.
    await page.getByTestId("script-undo").click();
    await expect.poll(async () => texts(page)).toEqual(before);
    await page.getByTestId("script-redo").click();
    await expect.poll(async () => texts(page)).toEqual(moved);

    // Keyboard undo and redo work from inside a line, too.
    await field(page, 2).click();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => texts(page)).toEqual(before);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(async () => texts(page)).toEqual(moved);

    // Reload: the plan is saved with the project and everything is still there.
    await page.evaluate(async () => { await (window as unknown as Hook).__openreelE2E.project.getState().forceSave(); });
    await page.reload();
    await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 60_000 });
    // The view is remembered: Doc view again, with the six lines.
    await expect(page.getByTestId("script-page")).toBeVisible({ timeout: 60_000 });
    await expect(rows(page)).toHaveCount(6, { timeout: 30_000 });
    expect(await rows(page).getByTestId("script-text").evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value))).toEqual(moved);
    expect(page.url()).toContain(id);
  });

  test("Enter, Backspace, the slash menu, shots, the Shot list tab, Your style's rules, the length", async ({ page }) => {
    test.setTimeout(240_000);
    await openScript(page);
    await typeScript(page);

    // Backspace on an empty line removes it; Enter makes one below.
    await field(page, 5).click();
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(7);
    await page.keyboard.press("Backspace");
    await expect(rows(page)).toHaveCount(6);
    await expect.poll(async () => (await texts(page)).length).toBe(6);

    // The slash menu: End makes line 6 the end line.
    await field(page, 5).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await expect(page.getByTestId("script-slash")).toBeVisible();
    await expect(page.getByTestId("script-slash").getByRole("menuitem")).toHaveText(["Hook", "Line", "End", "B-roll note", "Screen note"]);
    await page.getByTestId("script-slash").getByRole("menuitem", { name: "End" }).click();
    await expect.poll(async () => (await planLines(page)).at(-1)?.role).toBe("end");
    await expect(rows(page).last().getByTestId("script-label")).toHaveText("End");

    // The layout dropdown, a shot note, and the Screen note shortcut.
    await rows(page).nth(1).getByTestId("script-layout").selectOption("screen-only");
    await rows(page).nth(1).getByTestId("script-note").fill("the Cobble timeline");
    await rows(page).nth(1).getByTestId("script-note").press("Enter");
    await rows(page).nth(2).getByTestId("script-layout").selectOption("broll-over-voice");
    await rows(page).nth(2).getByTestId("script-note").fill("laptop, typing");
    await rows(page).nth(2).getByTestId("script-note").press("Enter");
    await expect.poll(async () => (await planLines(page)).slice(1, 3).map((l: { layout: string; note?: string }) => [l.layout, l.note])).toEqual([["screen-only", "the Cobble timeline"], ["broll-over-voice", "laptop, typing"]]);
    await expect(rows(page).nth(1).locator('[data-layout-icon="screen-only"]')).toBeVisible();

    // The Shot list tab groups the plan by shot; a tick is saved with the project.
    await page.getByTestId("script-tab-shots").click();
    const list = page.getByTestId("shot-checklist");
    await expect(list).toContainText("Face, close-up");
    await expect(list).toContainText("Screen recording: the Cobble timeline");
    await expect(list).toContainText("B-roll: laptop, typing");
    await list.getByTestId("shot-tick").nth(1).check();
    await expect.poll(async () => page.evaluate(() => Object.values((window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan.checklist ?? {}))).toEqual([true]);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
    await page.getByTestId("shot-copy").click();
    await expect(page.getByTestId("shot-copy")).toContainText("Copied");
    const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
    if (copied) expect(copied).toMatch(/^\[ \] Face, close-up \(/m);
    await page.getByTestId("script-tab-script").click();

    // Rules live in Your style (the sidebar's profile menu), editable and kept on this device, with the rate.
    await page.getByTestId("script-sidebar-open").click();
    await page.getByTestId("profile-menu").click();
    await page.getByTestId("menu-style").click();
    const style = page.getByTestId("your-style");
    await expect(style.getByTestId("your-style-rate")).toContainText("2.7 words a second, until I've heard you more.");
    await style.getByRole("checkbox", { name: /No line starts with/ }).uncheck();
    await expect(page.getByTestId("script-margin-note").filter({ hasText: "and then" })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("cobble-script-rules"))).toContain('"connector":{"on":false');
    await style.getByRole("checkbox", { name: /No line starts with/ }).check();
    await expect(page.getByTestId("script-margin-note").filter({ hasText: "and then" })).toHaveCount(1);
    await expect(style.getByTestId("your-style-kept")).toContainText("Kept on this device.");
    await page.keyboard.press("Escape");
    await expect(style).toHaveCount(0);

    // Estimated length under the title, from the usual rate.
    await expect(page.getByTestId("script-length")).toContainText(/^about \d+ s · \d+ shots?$/);
  });

  test("an agent's one inline suggestion: Tab accepts, Esc skips, never while typing; plan tools never overwrite the person", async ({ page }) => {
    test.setTimeout(240_000);
    await openScript(page);
    await typeScript(page);
    const tool = (name: string, args: Record<string, unknown>) =>
      page.evaluate(async ([n, a]) => {
        const { handleTool } = await import("/src/agent-bridge/session.ts" as string);
        return handleTool(n as string, a);
      }, [name, args] as const) as Promise<{ text: string; isError?: boolean }>;
    const ids = (await planLines(page)).map((l: { id: string }) => l.id);

    // One suggestion at a time; a new one replaces the old.
    expect((await tool("script_suggest_line", { lineId: ids[2], text: "I tried three tools" })).text).toMatch(/^Done/);
    expect((await tool("script_suggest_line", { lineId: ids[3], text: "But then I found the real problem", reason: "moves on with but" })).text).toMatch(/^Done/);
    await expect(page.getByTestId("script-suggestion")).toHaveCount(1);
    await expect(rows(page).nth(3).getByTestId("script-suggestion")).toContainText("But then I found the real problem");
    // Esc skips it and the line is as it was.
    await field(page, 3).click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("script-suggestion")).toHaveCount(0);
    expect((await texts(page))[3]).toBe(LINES[3]);
    // Tab accepts.
    await tool("script_suggest_line", { lineId: ids[3], text: "But then I found the real problem" });
    await field(page, 3).click();
    await page.keyboard.press("Tab");
    await expect.poll(async () => (await texts(page))[3]).toBe("But then I found the real problem");
    await expect(page.getByTestId("script-suggestion")).toHaveCount(0);
    // Not while the person is typing in that line.
    await field(page, 2).click();
    await page.keyboard.type("!");
    const refused = await tool("script_suggest_line", { lineId: ids[2], text: "Something else" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("typing");
    // Leaving the line puts the typing in the plan; that is its own step.
    await field(page, 5).click();
    await expect.poll(async () => (await texts(page))[2]).toBe(`${LINES[2]}!`);

    // The agent never overwrites a line the person wrote: it is told to ask, and nothing changes.
    const edit = await tool("plan_edit_line", { lineId: ids[1], text: "Reworded by the agent" });
    expect(edit.isError).toBe(true);
    expect(edit.text).toContain("is yours");
    const remove = await tool("plan_remove_line", { lineId: ids[1] });
    expect(remove.isError).toBe(true);
    const set = await tool("plan_set", { lines: [{ text: "A", role: "hook" }, { text: "B" }] });
    expect(set.isError).toBe(true);
    expect(set.text).toContain("nothing was changed");
    await expect.poll(async () => (await texts(page)).length).toBe(6);
    // A shot is not words, so the layout may change; after a yes, confirmOverwrite changes the line.
    expect((await tool("plan_set_layout", { lineId: ids[1], layout: "screen-only", shotNote: "stripe" })).text).toMatch(/^Done/);
    expect((await tool("plan_edit_line", { lineId: ids[1], text: "I tried three tools, and they failed", confirmOverwrite: true })).text).toMatch(/^Done/);
    await expect(field(page, 1)).toHaveValue("I tried three tools, and they failed");
    // Undo takes the whole request back.
    await page.getByTestId("script-undo").click();
    await expect(field(page, 1)).toHaveValue(LINES[1]);
  });
});
