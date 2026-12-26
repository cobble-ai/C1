import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";
import { buildCut, openShoot } from "./plan-shoot";
import { drawnShoot } from "./p27-shoot";

/** Prompt 27: one run of six asks with the real agent, on a drawn cut. Never in the suite: needs COBBLE_REAL_P27_OUT, a folder outside the repo. */
const OUT = process.env.COBBLE_REAL_P27_OUT ?? "";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
test.skip(!OUT, "needs COBBLE_REAL_P27_OUT (a folder outside the repo)");

const ASKS = [
  "a title that says Day 1",
  "a chart of my followers from 200 to 1,000 over 3 months",
  "a big number: 160 downloads",
  "put a box around the timeline on the screen recording",
  "split screen: me on top, the app below",
  "make something that shows how fast this was",
];

test("six asks with the real agent", async ({ page }) => {
  test.setTimeout(60 * 60_000);
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  const port = await freePort();
  await page.addInitScript((model) => { if (window === window.top) localStorage.setItem("cobble-agent-model", model); }, MODEL);
  await openShoot(page, drawnShoot(), `/?bridgePort=${port}`);
  await buildCut(page);
  const companion = await startCompanion(page, port);
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p27-"));
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs"), workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: join(OUT, "raw.jsonl") } });
  const rows: unknown[] = [];
  try {
    await expectPaired(page);
    await runs.check();
    await page.evaluate(async (model) => { const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string); usePanel.getState().setModel(model); }, MODEL);
    // What is in the cut, by id: each ask's evidence is what it added or changed. The asks build on one another, as they would.
    const inCut = () => page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { project, getAllTextClips } = useProjectStore.getState();
      const items = [
        ...(project.codeOverlays ?? []).filter((item: { made?: unknown }) => item.made).map(({ code, ...rest }: any) => ({ kind: "made", ...rest, codeLength: code.length })),
        ...getAllTextClips().map((item: any) => ({ kind: "text", id: item.id, start: item.startTime, duration: item.duration, text: item.text, transform: item.transform })),
        ...project.timeline.tracks.flatMap((track: any) => track.clips.map((item: any) => ({ kind: "clip", id: item.id, start: item.startTime, duration: item.duration, transform: item.transform }))),
      ];
      return items as Array<{ kind: string; id: string; start: number; duration: number }>;
    });
    const cards = () => page.evaluate(async () => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      return usePanel.getState().cards.map((item: any) => ({ prompt: item.prompt, auto: Boolean(item.auto), told: item.auto ? String(item.shownContext ?? item.context ?? "") : "", result: item.result ?? "" })) as Array<{ prompt: string; auto: boolean; told: string; result: string }>;
    });
    const placeOf = async (words: string) => (await cards()).map((item) => (item.auto ? "" : item.prompt)).lastIndexOf(words);
    const ownLooks = async () => (await cards()).filter((item) => item.auto).map(({ told, result }) => ({ told, result }));
    // Quiet for three seconds: no run, and no second look being measured.
    const settled = async () => {
      let quiet = 0;
      await expect.poll(async () => {
        const busy = await page.evaluate(async () => {
          const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
          const { looking } = await import("/src/cut-review/auto-look.ts" as string);
          return Boolean(usePanel.getState().running() || looking());
        });
        quiet = busy ? 0 : quiet + 1;
        return quiet;
      }, { timeout: 9 * 60_000, intervals: [1_000] }).toBeGreaterThanOrEqual(3);
    };
    const panel = page.getByTestId("agent-panel");
    let before = await inCut();
    for (const [index, ask] of ASKS.entries()) {
      const from = Date.now();
      const looksBefore = (await ownLooks()).length;
      const overlaysBefore = await page.evaluate(async () => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); return JSON.stringify(useProjectStore.getState().project.codeOverlays ?? []); });
      await panel.getByTestId("agent-panel-input").fill(ask);
      await panel.getByTestId("agent-panel-input").press("Enter");
      // Cobble's own second looks are cards too (prompt 31): this ask's card is the one with its words. The second look has ended before anything is judged.
      await expect.poll(() => placeOf(ask), { timeout: 60_000 }).toBeGreaterThanOrEqual(0);
      const card = panel.getByTestId("agent-card").nth(await placeOf(ask));
      await expect(card).toHaveAttribute("data-state", /done|failed|stopped/, { timeout: 9 * 60_000 });
      const first = await card.getByTestId("agent-card-result").allInnerTexts();
      await settled();
      // A tiny question is a right answer when a number is missing: the person answers it once.
      let asked: string | null = null;
      if (await page.evaluate(async (was) => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); return JSON.stringify(useProjectStore.getState().project.codeOverlays ?? []) === was; }, overlaysBefore) && index === ASKS.length - 1) {
        asked = (await card.getByTestId("agent-card-result").allInnerTexts()).join(" ");
        await panel.getByTestId("agent-panel-input").fill("40 minutes");
        await panel.getByTestId("agent-panel-input").press("Enter");
        await expect.poll(() => placeOf("40 minutes"), { timeout: 60_000 }).toBeGreaterThanOrEqual(0);
        await expect(panel.getByTestId("agent-card").nth(await placeOf("40 minutes"))).toHaveAttribute("data-state", /done|failed|stopped/, { timeout: 9 * 60_000 });
        await settled();
      }
      const own = await ownLooks();
      const reply = asked === null ? first : await panel.getByTestId("agent-card").nth(await placeOf("40 minutes")).getByTestId("agent-card-result").allInnerTexts();
      await page.screenshot({ path: join(OUT, `${index + 1}-screen.png`) });
      // Evidence: the cut's own frames, three through each made clip, or through the split.
      const now = await inCut();
      const changed = now.filter((item) => JSON.stringify(item) !== JSON.stringify(before.find((old) => old.id === item.id)));
      const graphics = changed.filter((item) => item.kind !== "clip");
      const times = [...new Set((graphics.length ? graphics : changed).slice(0, 3).flatMap((item) => [0.12, 0.45, 0.9].map((part) => Math.round((item.start + item.duration * part) * 100) / 100)))];
      const pictures = times.length ? await page.evaluate(async (at) => {
        const { captureFrames } = await import("/src/agent-bridge/session.ts" as string);
        return ((await captureFrames(at, undefined, 540, true)).frames as Array<{ canvas: HTMLCanvasElement }>).map(({ canvas }) => canvas.toDataURL("image/jpeg", 0.9));
      }, times) : [];
      const found = { times, pictures };
      before = now;
      found.pictures.forEach((picture, i) => writeFileSync(join(OUT, `${index + 1}-frame-${i + 1}-at-${found.times[i]}s.jpg`), Buffer.from(picture.split(",")[1], "base64")));
      rows.push({ ask, asked, seconds: Math.round((Date.now() - from) / 1000), state: await card.getAttribute("data-state"), reply, secondLooks: own.slice(looksBefore), times: found.times, changed });
      writeFileSync(join(OUT, "result.json"), JSON.stringify(rows, null, 2));
    }
    console.log("P27 REAL", rows.length, "asks answered");
  } finally {
    runs.stopAll();
    await companion.close();
  }
});
