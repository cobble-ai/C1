import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { expectPaired, freePort, readBridgeToken } from "./cobble-bridge";
import { drawPictures, FLAWS, makeCutShoot, openCut, studyReel } from "./p25-cuts";

/**
 * Prompt 25's main test, with the person's own signed-in `claude` (Sonnet). Never in the suite: needs COBBLE_REAL_P25_OUT,
 * a folder outside the repo. Two cuts (p25-cuts.ts), all four lenses twice on each, run from the panel. A planted flaw
 * counts as found when a finding is about it, at its place; every other finding is written out to be judged by hand.
 * The secret word is in the plan's shot notes and the project's name; nothing the viewer gets or says may have it.
 */
const OUT = process.env.COBBLE_REAL_P25_OUT ?? "";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const RUNS = Number(process.env.COBBLE_REAL_RUNS ?? 2);
/** "drawn": pictures that show what the words say, instead of the generator's flat colours and test pattern. */
const DRAWN = process.env.COBBLE_REAL_P25_PICTURES === "drawn";
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SECRET = "PINEAPPLE";
const ANGLE = "I built a habit tracker in sixteen days without a backend, and it asks one question a day";

test.skip(!OUT, "needs COBBLE_REAL_P25_OUT (a folder outside the repo)");

type Finding = { id: string; lens: string; kind: string; at: number; end?: number; text: string; number?: { value: number; unit: string; target: number }; fix?: { kind: string } };

for (const kind of ["good", "flawed"] as const) {
  test(`the ${kind} cut, all lenses, ${RUNS} times`, async ({ page }) => {
    test.setTimeout(30 * 60_000);
    mkdirSync(OUT, { recursive: true });
    const flawed = kind === "flawed";
    await page.setViewportSize({ width: 1440, height: 900 });
    const port = await freePort();
    const shoot = makeCutShoot(flawed);
    if (DRAWN) await drawPictures(page, shoot);
    await openCut(page, shoot, `/?bridgePort=${port}`, { flawed, angle: ANGLE, secret: SECRET });
    await page.evaluate(async (name) => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); const { project } = useProjectStore.getState(); useProjectStore.setState({ project: { ...project, name } }); }, `${SECRET} habit video`);
    await studyReel(page);

    const work = mkdtempSync(join(tmpdir(), "cobble-real-p25-"));
    const token = await readBridgeToken(page, 60_000);
    const gate = new PairingGate();
    gate.arm(token);
    const relay = new EditorRelay(gate);
    const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], voice: true });
    const sessionFile = join(work, "session.json");
    writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
    const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(work, "agent"), env: { ...process.env } });
    // Everything the blind run is given, as the bridge got it.
    const given: Array<{ task: string; text: string; images: number }> = [];
    const start = runs.startBlind.bind(runs);
    runs.startBlind = async (request) => { given.push({ task: request.task, text: request.text, images: request.images?.length ?? 0 }); return start(request); };
    try {
      await expectPaired(page);
      await runs.check();
      await page.evaluate(async (model) => { const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string); usePanel.getState().setModel(model); }, MODEL);
      // Where each line landed in the cut, to place the flaws.
      const lines = await page.evaluate(async () => {
        const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
        const out: Record<string, { start: number; end: number }> = {};
        for (const clip of useProjectStore.getState().project.timeline.tracks.flatMap((t: { clips: unknown[] }) => t.clips) as Array<{ startTime: number; duration: number; metadata?: Record<string, string> }>) {
          if (clip.metadata?.planPart !== "speech") continue;
          const now = out[clip.metadata.planLineId] ?? { start: Infinity, end: 0 };
          out[clip.metadata.planLineId] = { start: Math.min(now.start, clip.startTime), end: Math.max(now.end, clip.startTime + clip.duration) };
        }
        return out;
      });
      await page.getByTestId("plan-check-button").click();
      const results = [];
      for (let run = 1; run <= RUNS; run += 1) {
        given.length = 0;
        // Each run stands alone: nothing kept from the one before.
        await page.getByTestId(run === 1 ? "review-run-all" : "review-again").click();
        await expect(page.getByTestId("review-stop")).toBeVisible();
        await expect(page.getByTestId("review-stop")).toHaveCount(0, { timeout: 6 * 60_000 });
        const review = await page.evaluate(async () => {
          const { planFindings, useReview } = await import("/src/cut-review/review-store.ts" as string);
          const { lenses, sound, watch, comparison } = useReview.getState();
          return { lenses, sound, watch, comparison, plan: planFindings() };
        });
        const all: Finding[] = [...review.plan, ...(["sound", "inspiration", "viewer"] as const).flatMap((lens) => review.lenses[lens].findings as Finding[])];
        const errors = Object.entries(review.lenses as Record<string, { status: string; error?: string }>).flatMap(([lens, state]) => (state.error ? [`${lens}: ${state.error}`] : []));
        const end = review.sound.seconds as number;
        const near = (f: Finding, from: number, to: number) => f.at <= to && (f.end ?? f.at) >= from;
        const about: Record<number, (f: Finding) => boolean> = {
          1: (f) => f.kind === "lead" || f.kind === "hook" || (f.lens === "viewer" && f.at < 2 && /silen|nothing|start|wait|quiet|before|blank/i.test(f.text)),
          2: (f) => (f.kind === "silence" || (f.lens === "viewer" && /silen|pause|gap|stop|quiet|dead/i.test(f.text))) && near(f, lines.one.start, lines.one.end),
          3: (f) => f.kind === "jump" && near(f, lines.four.start, lines.four.end) && /quieter/.test(f.text),
          4: (f) => (/^clipping/.test(f.kind) || (f.lens === "viewer" && /crackl|distort/i.test(f.text))) && near(f, lines.three.start, lines.three.end),
          5: (f) => (f.kind === "repeated" || /repeat|twice|again|same (line|sentence|thing)/i.test(f.text)) && near(f, lines.two.start, lines.two.end),
          // The plan lens says which words of the last line are not in the cut; the viewer says it breaks off.
          6: (f) => /^plan:text:/.test(f.id) && f.at >= lines.end.start - 0.1 || f.at > lines.end.start - 1.5 && (f.kind === "payoff" || f.kind === "unclear" || f.kind === "confusing") && f.lens === "viewer" && /cut|stop|end|finish|mid|unfinished|incomplete|share|never/i.test(f.text),
          7: (f) => f.kind === "shots",
        };
        const found = flawed ? FLAWS.map((flaw) => ({ ...flaw, by: all.filter(about[flaw.id]).map((f) => f.id) })) : [];
        const viewerSawEnd = all.some((f) => f.lens === "viewer" && about[6](f));
        const other = all.filter((f) => !found.some((flaw) => flaw.by.includes(f.id))).map(({ id, at, text }) => ({ id, at, text }));
        const blind = JSON.stringify({ given, watch: review.watch.watch });
        results.push({
          run, seconds: end, errors, found, viewerSawEnd, foundCount: found.filter((flaw) => flaw.by.length).length, other,
          secretSeen: blind.includes(SECRET), given: given.map(({ task, text, images }) => ({ task, images, text })),
          watch: review.watch, shape: review.comparison, sound: { lufs: review.sound.lufs, truePeak: review.sound.truePeak, clips: review.sound.clips.map((c: { start: number; lufs: number; key?: string }) => [c.key, c.start, c.lufs]), silences: review.sound.silences, lead: review.sound.lead, clipping: review.sound.clipping, noise: review.sound.noise }, findings: all,
        });
        console.log(`P25 REAL ${kind} run ${run}: ${flawed ? `${results[results.length - 1].foundCount} of 7 found, missed ${found.filter((flaw) => !flaw.by.length).map((flaw) => flaw.name).join("; ") || "none"}; ` : ""}other findings ${other.length}; secret seen ${blind.includes(SECRET)}${errors.length ? `; errors ${errors.join("; ")}` : ""}`);
        for (const f of other) console.log(`   ${f.id} @${f.at}: ${f.text}`);
        for (const lens of ["plan", "sound", "inspiration", "viewer"]) {
          await page.getByTestId(`lens-${lens}`).click();
          await page.screenshot({ path: join(OUT, `${kind}-${run}-${lens}.png`) });
        }
        writeFileSync(join(OUT, `${kind}-result.json`), JSON.stringify({ model: MODEL, pictures: DRAWN ? "drawn" : "generated", lines, results }, null, 2));
        expect(blind).not.toContain(SECRET);
        expect(errors).toEqual([]);
      }
    } finally {
      runs.stopAll();
      await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
    }
  });
}
