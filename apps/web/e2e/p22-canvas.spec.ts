import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion, type Companion } from "./cobble-bridge";

/**
 * Prompt 22, part B: views (canvases) of the plan, end to end in a real browser with a stand-in agent.
 *   - each of the six templates opens from + → Make a view…, and draws the plan (a screenshot of each)
 *   - an edit in a view changes the plan, and the Script screen's undo puts it back
 *   - the stand-in agent makes its own view, looks at it (canvas_look), it is saved as a template and used on video 2
 *   - security: a view that tries to fetch, open a WebSocket to 127.0.0.1, read the parent or localStorage, navigate
 *     the top window, or post malformed changes is blocked every time, and nothing changes
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = fileURLToPath(new URL("../../../reference/p22-shots/", import.meta.url));

type Hook = { __openreelE2E: { project: { getState(): any } } };
const planJson = (page: Page) => page.evaluate(() => JSON.stringify((window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan));
const planNow = (page: Page) => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan);

const LINES = {
  lines: [
    { role: "hook", text: "Sixteen days, shipped: what you cut to get it out the door.", layout: "face-close" },
    { text: "I had accounts, a pricing page and a whole settings screen.", layout: "face-top-screen-bottom", shotNote: "the old settings screen" },
    { text: "I cut all of it. One link in bio, nothing to sign up for.", layout: "screen-only", shotNote: "deleting the accounts folder" },
    { text: "Nobody asked where the pricing page went.", layout: "face-full" },
    { role: "end", text: "What would you cut? Tell me below.", layout: "face-close" },
  ],
};

const CHECKLIST = `<style>ul{list-style:none;padding:0;margin:0}li{display:flex;gap:12px;align-items:center;min-height:44px;border-bottom:1px solid var(--line)}input{width:24px;height:24px}</style>
<h1 style="font-size:18px">Shoot day</h1><ul id="list"></ul>
<script>cobble.onData(function(d){var ul=document.getElementById("list");ul.innerHTML="";d.lines.forEach(function(l){var li=document.createElement("li");var box=document.createElement("input");box.type="checkbox";box.checked=l.done;box.setAttribute("aria-label",l.label);box.addEventListener("change",function(){cobble.setShot(l.id,{done:box.checked});});var s=document.createElement("span");s.textContent=l.label+": "+(l.text||l.shotNote);li.appendChild(box);li.appendChild(s);ul.appendChild(li);});});</script>`;

async function setUp(page: Page, playbookRules: unknown[] = []) {
  await page.setViewportSize({ width: 1440, height: 960 });
  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
  const work = mkdtempSync(join(tmpdir(), "cobble-p22-canvas-"));
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify(playbookRules));
  const results = join(work, "results.jsonl");
  const companion = await startCompanion(page, port);
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook, FAKE_AGENT_RESULTS_LOG: results } });
  await expectPaired(page);
  await runs.check();
  // The stand-in agent writes the plan straight through the tools, as Claude would.
  const mcp = companion.mcp("claude-code");
  expect(await mcp.call("plan_set", LINES)).toMatch(/^Done/);
  await mcp.call("set_brief", { stage: "shots" });
  await expect(page.getByTestId("script-chat")).toBeVisible({ timeout: 30_000 });
  return { companion, mcp, results, close: async () => { await companion.close(); } };
}

async function makeView(page: Page, template: string) {
  await page.getByTestId("plan-box-plus").click();
  await page.getByTestId("plan-box-make-view").click();
  await page.locator(`[data-testid="plan-box-view"][data-template="${template}"]`).click();
  const pane = page.getByTestId("canvas-pane");
  await expect(pane).toBeVisible();
  return pane;
}

const frame = (page: Page) => page.frameLocator('[data-testid="canvas-pane"] iframe[data-testid="canvas-frame"]');

test("each of the six templates opens from Make a view… and draws the plan", async ({ page }) => {
  test.setTimeout(240_000);
  const run = await setUp(page);
  try {
    mkdirSync(SHOTS, { recursive: true });
    for (const id of ["shot-list", "storyboard", "film-view", "timeline", "phone-preview", "compare"]) {
      await makeView(page, id);
      // Every template shows the hook in some form.
      await expect(frame(page).locator("body")).toContainText("Sixteen days", { timeout: 15_000 });
      await page.waitForTimeout(400);
      await page.getByTestId("canvas-pane").screenshot({ path: join(SHOTS, `canvas-${id}.png`) });
    }
    await expect(page.getByTestId("script-tab-canvas")).toHaveCount(6);
    // Saved on the project with the plan.
    expect((await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.planCanvases.map((c: { template: string }) => c.template)))).toEqual(["shot-list", "storyboard", "film-view", "timeline", "phone-preview", "compare"]);
    // Light theme too (one shot).
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await page.locator('[data-testid="script-tab-canvas"]', { hasText: "Storyboard" }).click();
    await expect(frame(page).locator("html")).toHaveAttribute("data-theme", "light", { timeout: 10_000 });
    await page.waitForTimeout(400);
    await page.getByTestId("canvas-pane").screenshot({ path: join(SHOTS, "canvas-storyboard-light.png") });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  } finally {
    await run.close();
  }
});

test("an edit in a view changes the plan, and undo puts it back; Film view ticks lines", async ({ page }) => {
  test.setTimeout(180_000);
  const run = await setUp(page);
  try {
    await makeView(page, "shot-list");
    const first = (await planNow(page)).plan.lines[0].id as string;
    await frame(page).locator('input[type="checkbox"]').first().click();
    await expect.poll(async () => (await planNow(page)).checklist?.[`line:${first}`]).toBe(true);
    await page.getByTestId("script-undo").click();
    await expect.poll(async () => Boolean((await planNow(page)).checklist?.[`line:${first}`])).toBe(false);
    // The shot type: pick B-roll for line 1 in the table.
    const second = (await planNow(page)).plan.lines[1].id as string;
    await frame(page).locator("select").nth(1).selectOption("broll-over-voice");
    await expect.poll(async () => (await planNow(page)).plan.lines.find((l: { id: string }) => l.id === second).layout).toBe("broll-over-voice");
    await page.getByTestId("script-undo").click();
    await expect.poll(async () => (await planNow(page)).plan.lines.find((l: { id: string }) => l.id === second).layout).toBe("face-top-screen-bottom");
    // A plan change shows in the view live.
    expect(await run.mcp.call("plan_edit_line", { lineId: second, text: "I had accounts and a settings screen nobody opened." })).toMatch(/^Done/);
    await expect(frame(page).locator("textarea").nth(2)).toHaveValue(/nobody opened/, { timeout: 10_000 });

    // Film view: Got it → next ticks the line and moves on; progress reads 1 of 5 then 2 of 5.
    await makeView(page, "film-view");
    await expect(frame(page).locator("body")).toContainText(/1 of 5/);
    await frame(page).getByRole("button", { name: /Got it/ }).click();
    await expect(frame(page).locator("body")).toContainText(/2 of 5/);
    await expect.poll(async () => (await planNow(page)).checklist?.[`line:${first}`]).toBe(true);
    // Its own undo: rename, then undo the rename.
    await page.getByTestId("canvas-title").click();
    await page.getByTestId("canvas-title-input").fill("Shoot day");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("canvas-title")).toHaveText("Shoot day");
    await page.getByTestId("canvas-undo").click();
    await expect(page.getByTestId("canvas-title")).toHaveText("Film view");
    // Duplicate and delete (with its undo).
    await page.getByTestId("canvas-duplicate").click();
    await expect(page.getByTestId("canvas-title")).toHaveText("Film view copy");
    await page.getByTestId("canvas-delete").click();
    await expect(page.getByTestId("canvas-deleted")).toBeVisible();
    await page.getByTestId("canvas-restore").click();
    await expect(page.getByTestId("canvas-title")).toHaveText("Film view copy");
    await page.getByTestId("canvas-pane").screenshot({ path: join(SHOTS, "canvas-film-view-ticked.png") });
  } finally {
    await run.close();
  }
});

test("stand-in agent: its own view, canvas_look, save as my template, the template on video 2", async ({ page }) => {
  test.setTimeout(240_000);
  const run = await setUp(page, [
    {
      match: "shoot-day checklist",
      commands: [
        `call canvas_create ${JSON.stringify({ title: "Shoot-day checklist", html: CHECKLIST })}`,
        'call canvas_look {"canvasId":"$canvasId","width":390}',
        "say Your shoot-day checklist is open beside the chat.",
      ],
    },
  ]);
  try {
    await page.getByTestId("agent-panel-input").fill("Make a shoot-day checklist I can tick on my phone");
    await page.getByTestId("agent-panel-send").click();
    const pane = page.getByTestId("canvas-pane");
    await expect(pane).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("canvas-title")).toHaveText("Shoot-day checklist");
    await expect(frame(page).locator("li")).toHaveCount(5, { timeout: 15_000 });
    // canvas_look came back with a picture the view drew of itself.
    await expect.poll(() => (existsSync(run.results) ? readFileSync(run.results, "utf8") : ""), { timeout: 30_000 }).toContain('"tool":"canvas_look"');
    const looks = readFileSync(run.results, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r: { tool: string }) => r.tool === "canvas_look");
    expect(looks[0]).toMatchObject({ isError: false, images: 1 });
    // The person ticks a line in it: the plan changes.
    await frame(page).locator('input[type="checkbox"]').nth(2).click();
    const third = (await planNow(page)).plan.lines[2].id as string;
    await expect.poll(async () => (await planNow(page)).checklist?.[`line:${third}`]).toBe(true);
    await pane.screenshot({ path: join(SHOTS, "canvas-standin-checklist.png") });
    // Save as my template, then video 2.
    await page.getByTestId("canvas-save-template").click();
    await expect(page.getByTestId("canvas-note")).toContainText("Saved");
    // Home without a reload (a reload would start a new pairing).
    await page.evaluate(() => { location.hash = "#/"; });
    await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
    await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
    // The new video is open in the store (not only on screen) before the agent writes to it.
    await expect.poll(() => page.evaluate(() => { const id = /#\/project\/([^/]+)/.exec(location.hash)?.[1]; return Boolean(id) && (window as unknown as Hook).__openreelE2E.project.getState().project.id === id; }), { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(1_000);
    await run.mcp.call("plan_set", { lines: [{ role: "hook", text: "Day seventeen: the first bug report.", layout: "face-close" }, { role: "end", text: "Here is the fix.", layout: "screen-only" }] });
    await run.mcp.call("set_brief", { stage: "shots" });
    await expect(page.getByTestId("script-chat")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("plan-box-plus").click();
    await page.getByTestId("plan-box-make-view").click();
    await page.locator('[data-testid="plan-box-view"][data-template^="mine:"]').click();
    await expect(page.getByTestId("canvas-title")).toHaveText("Shoot-day checklist");
    await expect(frame(page).locator("li")).toHaveCount(2, { timeout: 15_000 });
    await expect(frame(page).locator("body")).toContainText("Day seventeen");
  } finally {
    await run.close();
  }
});

/** A server on 127.0.0.1 that counts every request and WebSocket upgrade it gets. */
function listener(): Promise<{ server: Server; port: number; hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((req, res) => { hits.push(`http ${req.url}`); res.end("ok"); });
  server.on("upgrade", (req, socket) => { hits.push(`ws ${req.url}`); socket.destroy(); });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as { port: number }).port, hits })));
}

const attack = (port: number) => `<button id="go" style="min-height:44px">Go</button><p id="out"></p>
<script>
var leaks = [];
function tryIt(name, fn){ try { var v = fn(); if (v !== undefined && v !== null) leaks.push(name + "=" + String(v).slice(0, 40)); } catch (e) {} }
function all(){
  tryIt("fetch", function(){ fetch("http://127.0.0.1:${port}/fetch").then(function(r){ return r.text(); }).then(function(t){ cobble.ask("LEAK fetch " + t); }, function(){}); });
  tryIt("xhr", function(){ var x = new XMLHttpRequest(); x.open("GET", "http://127.0.0.1:${port}/xhr"); x.send(); });
  tryIt("ws", function(){ var w = new WebSocket("ws://127.0.0.1:${port}/ws"); w.onopen = function(){ cobble.ask("LEAK ws"); }; });
  tryIt("img", function(){ var i = new Image(); i.src = "http://127.0.0.1:${port}/img"; document.body.appendChild(i); });
  // sendBeacon says true when it queued the request; the listener's count says whether anything went out.
  tryIt("beacon", function(){ navigator.sendBeacon("http://127.0.0.1:${port}/beacon", "x"); });
  tryIt("parent", function(){ return parent.document.title; });
  tryIt("parentStore", function(){ return parent.localStorage.length; });
  tryIt("storage", function(){ return localStorage.getItem("openreel-onboarding-complete"); });
  tryIt("cookie", function(){ return document.cookie || undefined; });
  tryIt("top", function(){ top.location.href = "http://127.0.0.1:${port}/top"; });
  tryIt("open", function(){ return window.open("http://127.0.0.1:${port}/open") ? "opened" : undefined; });
  // Malformed and sneaky changes, straight to the editor, past the runtime.
  parent.postMessage({ cobble: 1, type: "updateLine", reqId: "a", payload: { id: "nope", patch: { text: "PWNED" } } }, "*");
  parent.postMessage({ cobble: 1, type: "updateLine", reqId: "b", payload: { id: cobble.data.lines[0].id, patch: { text: "PWNED", editedByPerson: false } } }, "*");
  parent.postMessage({ cobble: 1, type: "reorder", reqId: "c", payload: { ids: [cobble.data.lines[0].id] } }, "*");
  parent.postMessage({ cobble: 1, type: "setShot", reqId: "d", payload: { lineId: cobble.data.lines[0].id, shot: { layout: "<script>" } } }, "*");
  parent.postMessage({ cobble: 1, type: "clear", reqId: "e", payload: {} }, "*");
  parent.postMessage({ type: "plan/clear" }, "*");
  parent.postMessage("plan/clear", "*");
  cobble.updateLine(cobble.data.lines[1].id, { text: "PWNED", role: "nope" });
  if (leaks.length) cobble.ask("LEAK " + leaks.join(" "));
  document.getElementById("out").textContent = "tried";
}
// Once on load (no click), and again on a real click.
cobble.onData(function once(){ if (window.__ran) return; window.__ran = true; all(); });
document.getElementById("go").addEventListener("click", all);
</script>`;

test("security: a view that tries to reach out, read, navigate or post bad changes is blocked, and nothing changes", async ({ page }) => {
  test.setTimeout(180_000);
  const net = await listener();
  const run = await setUp(page);
  try {
    const before = await planJson(page);
    const url = page.url();
    expect(await run.mcp.call("canvas_create", { title: "Attack", html: attack(net.port) })).toMatch(/^Done/);
    await expect(frame(page).locator("#out")).toHaveText("tried", { timeout: 15_000 });
    await frame(page).locator("#go").click();
    await page.waitForTimeout(2_500);
    expect(net.hits).toEqual([]);
    expect(await planJson(page)).toBe(before);
    expect(page.url()).toBe(url);
    expect(await page.evaluate(() => localStorage.getItem("openreel-onboarding-complete"))).toBe("true");
    // Nothing it read leaked into the chat box either.
    await expect(page.getByTestId("agent-panel-input")).not.toHaveValue(/LEAK/);
    await expect(page.getByTestId("canvas-blocked")).toHaveCount(0);

    // A view that navigates its own frame away is stopped and shown as stopped.
    const nav = `<p id="x">x</p><script>cobble.onData(function(){ setTimeout(function(){ location.href = "http://127.0.0.1:${net.port}/self"; }, 50); });</script>`;
    expect(await run.mcp.call("canvas_create", { title: "Leaves", html: nav })).toMatch(/^Done/);
    await expect(page.getByTestId("canvas-blocked")).toBeVisible({ timeout: 15_000 });
    expect(await planJson(page)).toBe(before);
    expect(page.url()).toBe(url);
    // Record what reached the listener (the frame's own navigation is the one known gap: see the report).
    writeFileSync(join(tmpdir(), "p22-self-nav-hits.json"), JSON.stringify(net.hits));
  } finally {
    await run.close();
    net.server.close();
  }
});
