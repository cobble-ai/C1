import { existsSync, rmSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { LINES, makeShoot, openShoot } from "./plan-shoot";

/**
 * Copy, look and keyboard on the plan screens (prompt 11, part 9), in a real browser on the generated plan shoot
 * (plan-shoot.ts): Script, Plan, Making the cut, and the editor's plan pieces (Plan tab, plan row, the Check button,
 * Cut vs your plan, the export dialog's line).
 *
 * On each screen it asserts:
 *  - no visible text says "take" or "takes" (the person's own lines are left out), and no "!" anywhere in what Cobble
 *    says (the person's own lines are left out);
 *  - every button, link, input, select and textarea has an accessible name and is at least 44 × 44 px;
 *  - a keyboard-only walk (Tab, Enter, Esc, arrow keys) reaches the screen's main action, and where the screen has a
 *    drag-to-reorder or a dialog, the keyboard does that too and the focus ring is drawn.
 *
 * Recorded exemptions from the 44 px rule (anything else under 44 px fails):
 *  - the plan row's segments in the editor's timeline: dense, 22 px, a shortcut for the Plan tab's 44 px lines;
 *  - the top bar's "Check against plan" button: 26 px like every control in that 40 px bar, with the bar's whole height
 *    as its hit area (an invisible layer 7 px above and below; the bar cannot hold 44 px), which this spec checks by
 *    hit-testing points on it; the Plan tab's 44 px "Review" button does the same job when something is open;
 *  - a native checkbox: its 44 px label is measured instead.
 */

const EXEMPT = ['[data-testid^="plan-seg-"]', '[data-testid="plan-check-button"]'];

interface Finding { screen: string; what: string }

/** Everything wrong with one screen: words, names and sizes. Runs in the page. */
async function audit(page: Page, screen: string, roots: string[]): Promise<Finding[]> {
  const found = await page.evaluate(({ roots, exempt, masks }) => {
    const out: string[] = [];
    const rootEls = roots.flatMap((selector) => [...document.querySelectorAll<HTMLElement>(selector)]);
    if (!rootEls.length) return [`no element matches ${roots.join(", ")}`];
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const textOf = (id: string) => document.getElementById(id)?.textContent?.trim() ?? "";
    const nameOf = (el: HTMLElement): string => {
      const label = el.getAttribute("aria-label")?.trim();
      if (label) return label;
      const by = el.getAttribute("aria-labelledby");
      if (by) { const joined = by.split(/\s+/).map(textOf).join(" ").trim(); if (joined) return joined; }
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
        const labels = [...(el.labels ?? [])].map((l) => l.textContent?.trim() ?? "").filter(Boolean);
        if (labels.length) return labels.join(" ");
      } else {
        const text = el.textContent?.trim();
        if (text) return text;
      }
      return el.getAttribute("title")?.trim() ?? "";
    };
    const mask = (text: string) => masks.reduce((rest, line) => rest.split(line).join(" "), text);
    for (const root of rootEls) {
      // Words: what the person reads, with the person's own lines left out.
      const visibleText = mask(root.innerText);
      const attributes = [...root.querySelectorAll<HTMLElement>("[aria-label], [title], [placeholder]")].flatMap((el) => [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("placeholder")]).filter((x): x is string => !!x).map(mask);
      for (const text of [visibleText, ...attributes]) {
        const take = text.match(/\btakes?\b/i);
        if (take) out.push(`says "${take[0]}": …${text.slice(Math.max(0, take.index! - 30), take.index! + 30).replace(/\s+/g, " ")}…`);
        const bang = text.indexOf("!");
        if (bang >= 0) out.push(`has "!": …${text.slice(Math.max(0, bang - 30), bang + 30).replace(/\s+/g, " ")}…`);
      }
      // Names and sizes of everything a person can operate.
      const controls = [...root.querySelectorAll<HTMLElement>("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=menuitem], [role=checkbox]")].filter(shown);
      for (const el of controls) {
        const describe = `${el.tagName.toLowerCase()}${el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : ""} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
        if (!nameOf(el)) out.push(`no accessible name: ${describe}`);
        if (exempt.some((selector) => el.matches(selector))) continue;
        const checkable = el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio");
        const box = (checkable ? el.closest("label") ?? el : el).getBoundingClientRect();
        if (box.width < 43.5 || box.height < 43.5) out.push(`under 44 px (${Math.round(box.width)} × ${Math.round(box.height)}): ${describe}`);
      }
    }
    return out;
  }, { roots, exempt: EXEMPT, masks: LINES.map((line) => line.text) });
  return found.map((what) => ({ screen, what }));
}

const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  return { testid: el?.getAttribute("data-testid") ?? "", tag: el?.tagName.toLowerCase() ?? "", label: el?.getAttribute("aria-label") ?? el?.textContent?.trim().slice(0, 40) ?? "" };
});

/** Tab (or Shift+Tab) until the element with this test id has the focus. Returns how many presses it took. */
async function tabTo(page: Page, testid: string, max = 150, back = false): Promise<number> {
  for (let i = 1; i <= max; i += 1) {
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
    if ((await focused(page)).testid === testid) return i;
  }
  throw new Error(`Tab never reached [data-testid=${testid}] in ${max} presses; last at ${JSON.stringify(await focused(page))}`);
}

const startOfPage = (page: Page) => page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });

/** The outline the browser draws around the focused element is at least 2 px (a ring, not nothing). */
const ringWidth = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return 0;
  const s = getComputedStyle(el);
  const outline = s.outlineStyle !== "none" ? parseFloat(s.outlineWidth) : 0;
  const border = el.matches("textarea, input") && s.borderStyle !== "none" ? parseFloat(s.borderTopWidth) : 0;
  return Math.max(outline, border, el.closest("label")?.matches(":focus-within") ? parseFloat(getComputedStyle(el.closest("label")!).outlineWidth) : 0);
});

const route = (page: Page, projectId: string, screen: "script" | "plan" | "cut") =>
  page.evaluate(({ projectId, screen }) => { location.hash = `#/project/${projectId}/${screen}`; }, { projectId, screen });

const fail = (findings: Finding[]) => findings.map((f) => `[${f.screen}] ${f.what}`);

test.describe.configure({ mode: "serial" });

test("copy, size and keyboard on Script, Plan, Making the cut and the editor's plan pieces", async ({ page }) => {
  test.setTimeout(420_000);
  const shoot = makeShoot();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const findings: Finding[] = [];
  try {
    const projectId = await openShoot(page, shoot);
    await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      await useProjectStore.getState().forceSave();
    });

    // ================================================ Script ======================================================
    await route(page, projectId, "script");
    await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("script-row")).toHaveCount(LINES.length);
    findings.push(...await audit(page, "script", ['[data-testid="script-screen"]']));
    await page.getByTestId("script-tab-shots").click();
    findings.push(...await audit(page, "script (shot list)", ['[data-testid="script-screen"]']));
    await page.getByTestId("script-tab-script").click();
    // The rules are in Your style, from the sidebar's profile menu (the sidebar starts closed).
    if (await page.getByTestId("script-sidebar-open").isVisible()) await page.getByTestId("script-sidebar-open").click();
    await page.getByTestId("profile-menu").click();
    await page.getByTestId("menu-style").click();
    findings.push(...await audit(page, "script (your style)", ['[data-testid="your-style"]']));
    await page.keyboard.press("Escape");

    await test.step("Script: Tab reaches a line, Enter adds one, arrow keys move it, Tab accepts and Esc skips a suggestion", async () => {
      await startOfPage(page);
      await tabTo(page, "script-text");
      expect(await ringWidth(page)).toBeGreaterThanOrEqual(1);
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("script-row")).toHaveCount(LINES.length + 1);
      // The new empty line has the focus; remove it with Backspace (the keyboard path back).
      await page.keyboard.press("Backspace");
      await expect(page.getByTestId("script-row")).toHaveCount(LINES.length);

      // The row handle: Tab reaches it, an arrow key moves the line, the focus stays on the handle, a status line says so.
      const order = () => page.getByTestId("script-row").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-line-id")));
      const before = await order();
      await page.getByTestId("script-handle").nth(2).focus();
      expect(await ringWidth(page)).toBeGreaterThanOrEqual(2);
      await page.keyboard.press("ArrowUp");
      await expect.poll(order).toEqual([before[0], before[2], before[1], ...before.slice(3)]);
      expect((await focused(page)).testid).toBe("script-handle");
      await expect(page.getByTestId("script-announce")).toContainText("Moved");
      expect(await page.evaluate(() => (document.activeElement as HTMLElement).closest("li")?.getAttribute("data-line-id"))).toBe(before[2]);
      await page.keyboard.press("ArrowDown");
      await expect.poll(order).toEqual(before);

      // Tab accepts one suggestion, Esc skips another.
      const tool = (name: string, args: Record<string, unknown>) => page.evaluate(async ([n, a]) => {
        const { handleTool } = await import("/src/agent-bridge/session.ts" as string);
        return handleTool(n as string, a);
      }, [name, args] as const) as Promise<{ text: string; isError?: boolean }>;
      await tool("script_suggest_line", { lineId: "L2", text: "I timed my last video: six hours.", reason: "shorter" });
      await expect(page.getByTestId("script-suggestion")).toBeVisible();
      await page.getByTestId("script-text").nth(1).focus();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("script-suggestion")).toHaveCount(0);
      await tool("script_suggest_line", { lineId: "L2", text: "I timed my last video: six hours.", reason: "shorter" });
      await page.getByTestId("script-text").nth(1).focus();
      await page.keyboard.press("Tab");
      await expect.poll(() => page.evaluate(() => (window as unknown as { __openreelE2E: { project: { getState(): { project: { videoPlan: { plan: { lines: Array<{ id: string; text: string }> } } } } } } }).__openreelE2E.project.getState().project.videoPlan.plan.lines.find((l) => l.id === "L2")?.text)).toBe("I timed my last video: six hours.");
      // Undo puts the person's line back, so the rest of the run reads the same plan.
      await page.getByTestId("script-undo").click();
    });

    // ================================================ Plan ========================================================
    await route(page, projectId, "plan");
    await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("plan-row")).toHaveCount(LINES.length);
    findings.push(...await audit(page, "plan", ['[data-testid="plan-screen"]']));

    await test.step("Plan: the picker is a dialog the keyboard can use and leave; rows move with arrow keys", async () => {
      await startOfPage(page);
      // "Add a clip" on line 5 opens the picker; the first clip has the focus; Tab stays inside; Esc closes and gives the focus back.
      await page.keyboard.press("Shift"); // a key press first, so the browser treats the next focus as the keyboard's
      await page.getByTestId("plan-add-clip").first().focus();
      expect(await ringWidth(page)).toBeGreaterThanOrEqual(2);
      await page.keyboard.press("Enter");
      const picker = page.getByTestId("clip-picker");
      await expect(picker).toBeVisible();
      findings.push(...await audit(page, "plan (clip picker)", ['[data-testid="clip-picker"]']));
      expect(await picker.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      for (let i = 0; i < 12; i += 1) {
        await page.keyboard.press("Tab");
        expect(await picker.evaluate((el) => el.contains(document.activeElement)), `Tab ${i + 1} left the picker`).toBe(true);
      }
      await page.keyboard.press("Shift+Tab");
      expect(await picker.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(picker).toHaveCount(0);
      expect((await focused(page)).testid).toBe("plan-add-clip");

      // Row order by the keyboard: a handle, an arrow key, the focus stays, a status line says so.
      const order = () => page.getByTestId("plan-row").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-line-id")));
      const before = await order();
      await page.getByTestId("plan-handle").nth(1).focus();
      await page.keyboard.press("ArrowDown");
      await expect.poll(order).toEqual([before[0], before[2], before[1], ...before.slice(3)]);
      expect((await focused(page)).testid).toBe("plan-handle");
      await expect(page.getByTestId("plan-announce")).toContainText("Moved");
      await page.keyboard.press("ArrowUp");
      await expect.poll(order).toEqual(before);
    });

    await test.step("Plan: Tab reaches Make the cut and Enter opens it", async () => {
      await startOfPage(page);
      await tabTo(page, "plan-make-cut", 200);
      expect(await ringWidth(page)).toBeGreaterThanOrEqual(2);
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("cut-screen")).toBeVisible({ timeout: 30_000 });
    });

    // ================================================ Making the cut ==============================================
    await test.step("Making the cut: the stages, then each question by keyboard, then Open the cut", async () => {
      await expect(page.getByTestId("cut-stages")).toBeVisible({ timeout: 30_000 });
      findings.push(...await audit(page, "making the cut (stages)", ['[data-testid="cut-screen"]']));
      await expect(page.getByTestId("cut-question").or(page.getByTestId("cut-done"))).toBeVisible({ timeout: 240_000 });
      let audited = false;
      for (let i = 0; i < 8 && (await page.getByTestId("cut-question").count()) > 0; i += 1) {
        // The recommended answer has the focus, so Enter answers and Esc skips.
        await expect.poll(async () => (await focused(page)).testid, { timeout: 5000 }).toMatch(/^cut-option-/);
        if (!audited) {
          findings.push(...await audit(page, "making the cut (a question)", ['[data-testid="cut-screen"]']));
          audited = true;
        }
        await page.keyboard.press(i % 2 === 0 ? "Escape" : "Enter");
        await page.waitForTimeout(300);
      }
      await expect(page.getByTestId("cut-done")).toBeVisible({ timeout: 120_000 });
      findings.push(...await audit(page, "making the cut (done)", ['[data-testid="cut-screen"]']));
      expect((await focused(page)).testid).toBe("cut-open");
      expect(await ringWidth(page)).toBeGreaterThanOrEqual(2);
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("plan-check-button")).toBeVisible({ timeout: 60_000 });
    });

    // ================================================ The editor ==================================================
    await page.getByTestId("media-plan").click();
    await expect(page.getByTestId("plan-tab")).toBeVisible();
    findings.push(...await audit(page, "editor (plan tab, plan row, top bar)", ['[data-testid="plan-tab"]', '[data-testid="plan-row"]', '[data-testid="plan-check-button"]']));

    await test.step("Editor: the Check button has the bar-high hit area, Tab reaches it, Enter opens the panel, Esc closes it", async () => {
      const button = page.getByTestId("plan-check-button");
      const box = (await button.boundingBox())!;
      const hits = await page.evaluate(({ x, top, bottom }) => [top - 6, top + 1, bottom - 1, bottom + 6].map((y) => {
        const el = document.elementFromPoint(x, y);
        return !!el?.closest('[data-testid="plan-check-button"]');
      }), { x: box.x + box.width / 2, top: box.y, bottom: box.y + box.height });
      expect(hits, "points 6 px above and below the button still hit it").toEqual([true, true, true, true]);

      await startOfPage(page);
      await tabTo(page, "plan-check-button", 400);
      expect(await ringWidth(page)).toBeGreaterThanOrEqual(2);
      await page.keyboard.press("Enter");
      const panel = page.getByTestId("plan-check-panel");
      await expect(panel).toBeVisible();
      findings.push(...await audit(page, "editor (Cut vs your plan)", ['[data-testid="plan-check-panel"]']));
      expect(await panel.evaluate((el) => el === document.activeElement || el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Tab");
      expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      expect((await focused(page)).testid).toBe("plan-check-button");
    });

    await test.step("Editor: the export dialog's plan line", async () => {
      await page.getByRole("button", { name: "Export", exact: true }).first().click();
      await expect(page.getByTestId("export-plan-line")).toBeVisible();
      await page.waitForTimeout(800); // the dialog zooms in; measure it at rest
      findings.push(...await audit(page, "editor (export line)", ['[data-testid="export-plan-line"]']));
      await page.getByTestId("export-plan-review").focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("plan-check-panel")).toBeVisible();
    });

    expect(fail(findings)).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    if (existsSync(shoot.dir)) rmSync(shoot.dir, { recursive: true, force: true });
  }
});
