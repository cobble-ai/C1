import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort, readBridgeToken } from "./cobble-bridge";

/**
 * Prompt 31: Cobble's judge on finished videos, run by hand with the person's own signed-in `claude`. Never in the suite.
 *   COBBLE_REAL_FILES  a text file, one absolute video path a line
 *   COBBLE_REAL_WORDS  a JSON file { fileName: [{ text, start, end }] }, each video's words
 *   COBBLE_REAL_OUT    a folder outside the repo: the answers, the numbers, and the sheets the judge was given
 *   COBBLE_REAL_RUNS   times each video is judged (default 1)
 * Each video goes on the timeline of a new project as one clip, so the judge gets what it always gets and knows no plan.
 */
const { COBBLE_REAL_FILES: LIST, COBBLE_REAL_WORDS: WORDS, COBBLE_REAL_OUT: OUT } = process.env;
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const RUNS = Number(process.env.COBBLE_REAL_RUNS ?? 1);
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const REPO = fileURLToPath(new URL("../../../", import.meta.url));

test.skip(!LIST || !WORDS || !OUT, "needs COBBLE_REAL_FILES, COBBLE_REAL_WORDS and COBBLE_REAL_OUT");

const files = LIST ? readFileSync(LIST, "utf8").split("\n").map((line) => line.trim()).filter(Boolean) : [];
for (const [index, path] of files.entries()) {
  test(`judge ${index + 1}`, async ({ page }) => {
    test.setTimeout(20 * 60_000 * RUNS);
    const out = resolve(OUT!);
    const inside = relative(resolve(REPO), out);
    expect(inside.startsWith("..") || isAbsolute(inside), "COBBLE_REAL_OUT must be outside the repo").toBe(true);
    mkdirSync(out, { recursive: true });
    const words = (JSON.parse(readFileSync(WORDS!, "utf8")) as Record<string, unknown[]>)[basename(path)];
    expect(words, `words for ${basename(path)}`).toBeTruthy();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => { localStorage.setItem("openreel-onboarding-complete", "true"); localStorage.setItem("openreel-mograph-tour-complete", "true"); });
    const port = await freePort();
    await page.goto(`/?bridgePort=${port}`);
    await page.evaluate(() => { const input = document.createElement("input"); input.type = "file"; input.id = "real-file"; document.body.append(input); });
    await page.locator("#real-file").setInputFiles(path);
    const placed = await page.evaluate(async (list) => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      const { useUIStore } = await import("/src/stores/ui-store.ts" as string);
      const file = (document.getElementById("real-file") as HTMLInputElement).files![0];
      const store = () => useProjectStore.getState();
      store().createNewProject("One video", { width: 1080, height: 1920, frameRate: 30 });
      const made = await store().importMedia(file);
      const item = store().project.mediaLibrary.items[0];
      if (!item) return { error: JSON.stringify(made) };
      const shape = item.metadata.width / item.metadata.height;
      if (shape > 1) store().updateSettings?.({ width: 1920, height: 1080 });
      const cues = (list as Array<{ text: string; start: number; end: number }>).length ? [{ id: "cue", text: "", startTime: list[0].start, endTime: list[list.length - 1].end, words: list.map((w) => ({ text: w.text, startTime: w.start, endTime: w.end })) }] : [];
      await getSourceTranscriptStore().getState().adopt(item, cues, "whisper.cpp");
      let track = store().project.timeline.tracks.find((t: { type: string }) => t.type === "video");
      if (!track) { await store().addTrack("video"); track = store().project.timeline.tracks.find((t: { type: string }) => t.type === "video"); }
      await store().addClip(track.id, item.id, 0);
      useUIStore.getState();
      return { seconds: item.metadata.duration, clips: store().project.timeline.tracks.flatMap((t: { clips: unknown[] }) => t.clips).length };
    }, words as Array<{ text: string; start: number; end: number }>);
    console.log(basename(path), JSON.stringify(placed));
    expect(placed.clips).toBeGreaterThan(0);
    await page.evaluate(() => { window.location.hash = "#/editor"; });
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => page.evaluate(async () => { const { useEngineStore } = await import("/src/stores/engine-store.ts" as string); return Boolean(useEngineStore.getState().getVideoEngine()); }), { timeout: 60_000 }).toBe(true);

    const work = mkdtempSync(join(tmpdir(), "cobble-real-p31-"));
    const token = await readBridgeToken(page, 60_000);
    const gate = new PairingGate();
    gate.arm(token);
    const relay = new EditorRelay(gate);
    const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], voice: true });
    const sessionFile = join(work, "session.json");
    writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
    const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(work, "agent"), env: { ...process.env } });
    const name = `${String(index + 1).padStart(2, "0")}-${basename(path).replace(/[^\w.-]+/g, "_").slice(0, 30)}`;
    let sheets = 0;
    const start = runs.startBlind.bind(runs);
    runs.startBlind = async (request) => {
      (request.images ?? []).forEach((image, i) => writeFileSync(join(out, `${name}-sheet-${i + 1}.jpg`), Buffer.from(image.data, "base64")));
      sheets = request.images?.length ?? 0;
      writeFileSync(join(out, `${name}-given.txt`), request.text);
      return start(request);
    };
    const heard = runs as unknown as { emit: (runId: string, event: { kind: string; text?: string }) => void };
    const emit = heard.emit.bind(runs);
    heard.emit = (runId, event) => { if (event.kind === "end") writeFileSync(join(out, `${name}-answer.txt`), event.text ?? ""); emit(runId, event); };
    try {
      await expect.poll(() => page.evaluate(async () => (await import("/src/agent-bridge/client.ts" as string)).getBridgeSnapshot().status), { timeout: 20_000 }).toBe("paired");
      await runs.check();
      await page.evaluate(async (model) => { const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string); usePanel.getState().setModel(model); }, MODEL);
      const results = [];
      for (let run = 1; run <= RUNS; run += 1) {
        const result = await page.evaluate(async () => {
          const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
          const { runFirstWatch } = await import("/src/cut-review/first-watch-run.ts" as string);
          const { measureLook } = await import("/src/cut-review/look.ts" as string);
          const { measureCutSound } = await import("/src/cut-review/sound.ts" as string);
          const { project } = useProjectStore.getState();
          const a = performance.now();
          const sound = await measureCutSound(project).catch(() => null);
          const measured = await measureLook(project);
          const b = performance.now();
          const found = await runFirstWatch(project, sound, measured);
          return { measureMs: Math.round(b - a), watchMs: Math.round(performance.now() - b), input: { shots: measured.input.shots, captions: measured.input.captions.length }, ...found };
        });
        results.push(result);
        console.log(`${name} run ${run}: post ${result.watch.post}, made ${result.watch.made}; measured in ${result.measureMs} ms, watched in ${result.watchMs} ms, ${sheets} sheets`);
        console.log(`   numbers ${JSON.stringify(result.numbers)}`);
        for (const finding of result.findings) console.log(`   ${finding.at.toFixed(1)}${finding.end === undefined ? "" : `-${finding.end.toFixed(1)}`} ${finding.kind}: ${finding.text}`);
        writeFileSync(join(out, `${name}-result.json`), JSON.stringify({ model: MODEL, results }, null, 2));
      }
    } finally {
      runs.stopAll();
      await Promise.race([http.close(), new Promise((done) => setTimeout(done, 1_000))]);
    }
  });
}
