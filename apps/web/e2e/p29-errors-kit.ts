import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { startCompanion, type Companion } from "./cobble-bridge";

/** What the error tests share: a bridge with a stand-in agent, clips made here (good, broken, sound only) and screenshots. */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));

/** Screenshots go to COBBLE_P29_SHOTS (a folder), never into the repository. */
const SHOTS = process.env.COBBLE_P29_SHOTS ?? "";
export async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

export async function quiet(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-profile", localStorage.getItem("cobble-profile") ?? JSON.stringify({ state: { firstRunDone: true }, version: 1 }));
  });
}

export interface Bridge { companion: Companion; runs: AgentRuns; close: () => Promise<void> }

/** A bridge on `port` for the open page. `stamp`: an older build. `signedOut`: Claude Code is there, nobody signed in. */
export async function startBridge(page: Page, port: number, options: { stamp?: string; signedOut?: boolean; missing?: boolean; token?: string } = {}): Promise<Bridge> {
  const work = mkdtempSync(join(tmpdir(), "cobble-p29-errors-"));
  const companion = await startCompanion(page, port, { ...(options.stamp ? { stamp: options.stamp } : {}), ...(options.token ? { token: options.token } : {}) });
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const env = {
    ...process.env, COBBLE_AGENT_CLI: options.missing ? join(work, "nothing-here") : FAKE, FAKE_AGENT_RESULT_LAST_SAY: "1",
    ...(options.signedOut ? { FAKE_AGENT_SIGNED_OUT: "1" } : {}),
  };
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env });
  await runs.check();
  return { companion, runs, close: () => companion.close() };
}

const DIR = join(tmpdir(), "cobble-p29-errors-clips-v1");
export const clip = (name: string): string => join(DIR, name);
const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: "ignore" });

/** One clip that is fine and the ways a clip can be wrong. */
export function makeClips(): void {
  mkdirSync(DIR, { recursive: true });
  if (existsSync(clip("done.txt"))) return;
  ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=3", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", clip("good.mp4"));
  ffmpeg("-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=3", "-c:a", "aac", clip("voice only.m4a"));
  // A codec no browser decodes, in an ordinary-looking file.
  ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=2", "-c:v", "mpeg2video", "-pix_fmt", "yuv422p", clip("old camera.mov"));
  writeFileSync(clip("broken.mp4"), Buffer.from("this is not a movie ".repeat(40)));
  writeFileSync(clip("empty.mp4"), "");
  writeFileSync(clip("notes.txt"), "just some notes");
  writeFileSync(clip("done.txt"), "ok");
}

export const chatInput = (page: Page) => page.getByTestId("agent-panel").getByTestId("agent-panel-input");
export async function sendChat(page: Page, words: string): Promise<void> {
  const box = chatInput(page);
  await expect(box).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-connected", "true", { timeout: 15_000 });
  await box.fill(words);
  await box.press("Enter");
}
