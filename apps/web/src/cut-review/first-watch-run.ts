/**
 * Prompt 25, part 1b in the app: gather what a viewer gets, and ask an agent that knows nothing else. The run is
 * started by the bridge with no tools and no memory (see BlindStart): it cannot read the plan, so nothing here has to
 * trust it not to.
 */
import { fewer, insideVideo, measureTaste, readFirstWatch, readTexts, seenShots, sheetShape, viewerFindings, watchText, watchTimes, type Finding, type FirstWatch, type Project, type SoundReport, type TasteNumbers, type WatchPack } from "@openreel/core";
import type { BlindTask, RunEvent } from "@openreel/agent-bridge";
import { getBridgeSnapshot, onCompanionControl, sendToCompanion } from "../agent-bridge/client";
import { onBridgeGone } from "../agent-bridge/bridge-gone";
import { claudeProblem, problemWords } from "../services/plain-errors";
import { bridgeBehind, usePanel } from "../agent-bridge/agent-panel";
import { captureFrames } from "../agent-bridge/session";
import { cutWords } from "../agent-bridge/style-cut";
import { frameOf } from "../agent-bridge/made-clips";
import { captionsShown, measureLook, type Measured } from "./look";
import { contentSeconds } from "./sound";

export interface WatchImage {
  mimeType: string;
  data: string;
}

/** Frames beside each other with the time above each, so one picture shows two seconds of the video. */
export function contactSheets(frames: ReadonlyArray<{ time: number; canvas: HTMLCanvasElement }>, frame: { width: number; height: number }): WatchImage[] {
  const { columns, rows, width, height } = sheetShape(frame);
  const label = 26, gap = 6, each = columns * rows;
  const out: WatchImage[] = [];
  for (let from = 0; from < frames.length; from += each) {
    const part = frames.slice(from, from + each);
    const sheet = document.createElement("canvas");
    sheet.width = Math.min(columns, part.length) * (width + gap) - gap;
    sheet.height = Math.ceil(part.length / columns) * (height + label + gap) - gap;
    const context = sheet.getContext("2d")!;
    // The gaps are a colour no video is made of, so a dark frame's edge is seen.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, sheet.width, sheet.height);
    context.fillStyle = "#000000";
    context.font = "600 18px sans-serif";
    part.forEach(({ time, canvas }, i) => {
      const x = (i % columns) * (width + gap), y = Math.floor(i / columns) * (height + label + gap);
      context.fillText(`${time.toFixed(2)} s`, x + 4, y + 19);
      context.drawImage(canvas, x, y + label, width, height);
    });
    const data = sheet.toDataURL("image/jpeg", 0.78).split(",")[1];
    if (data) out.push({ mimeType: "image/jpeg", data });
  }
  return out;
}

/** What the viewer gets, and nothing else: no project name, plan, script, brief or chat. */
export async function gatherWatch(project: Project, sound: SoundReport | null): Promise<{ pack: WatchPack; images: WatchImage[] }> {
  const seconds = contentSeconds(project);
  if (!(seconds > 0)) throw new Error("There is nothing on the timeline to watch yet.");
  const frame = frameOf(project);
  // Drawn beside the preview, as the export draws them, so the person can go on working.
  const { frames, error } = await captureFrames(watchTimes(seconds), undefined, sheetShape(frame).width, true);
  if (error || !frames.length) throw new Error("The frames could not be read. Open the video in the editor, then run it again.");
  return {
    pack: {
      seconds,
      frames: frames.map(({ time }) => time),
      words: [...cutWords(project)].sort((a, b) => a.start - b.start).map(({ text, start, end }) => ({ text, start, end })),
      captions: captionsShown(project).filter((cue) => cue.text.trim()).map((cue) => ({ start: cue.startTime, end: cue.endTime, text: cue.text })),
      sound,
    },
    images: contactSheets(frames, frame),
  };
}

const LIMIT_MS = 6 * 60_000;

/** Why the first watch cannot run now, in plain words; null when it can. */
export function watchBlocked(): string | null {
  if (getBridgeSnapshot().status !== "paired") return "I need Claude to watch it. Connect Claude first.";
  if (bridgeBehind()) return "Cobble was updated, so the bridge needs a restart. Press Restart in the chat, then run this again.";
  const { cli } = usePanel.getState();
  if (cli?.state === "missing") return "The first watch needs Claude Code on this computer.";
  if (cli?.state === "signed-out") return "Claude Code is not signed in. Sign in, then run this again.";
  if (cli?.kind === "codex") return "The first watch needs Claude Code. Codex can't be kept from reading files, so it would not be a blind watch.";
  return null;
}

let queue: Promise<unknown> = Promise.resolve();
const RESTARTED = "The bridge restarted while I was watching. Run it again.";
/** What the bridge says while the run before this one, whose page went away, is still being stopped. */
const STILL_BUSY = "Claude is already watching the video. Wait for it to finish.";
/** The connection is back, and the run that was cut off has had time to stop. */
async function backAgain(): Promise<void> {
  await new Promise((done) => setTimeout(done, 1200));
  for (let waited = 0; waited < 6000 && watchBlocked(); waited += 200) await new Promise((done) => setTimeout(done, 200));
}
/** One blind run: its answer, or an error in plain words. The bridge does one at a time, so they wait their turn here. A connection that dropped on the way is asked again. */
export function askBlind(task: BlindTask, text: string, images: WatchImage[] = [], signal?: AbortSignal): Promise<string> {
  const turn = queue.then(async () => {
    for (let left = 3; ; left -= 1) {
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      try { return await runBlind(task, text, images, signal); } catch (error) {
        if (!left || !(error instanceof Error) || (error.message !== RESTARTED && error.message !== STILL_BUSY)) throw error;
        await backAgain();
      }
    }
  });
  queue = turn.catch(() => undefined);
  return turn;
}
function runBlind(task: BlindTask, text: string, images: WatchImage[] = [], signal?: AbortSignal): Promise<string> {
  const blocked = watchBlocked();
  if (blocked) return Promise.reject(new Error(blocked));
  const runId = `blind-${crypto.randomUUID()}`;
  return new Promise((resolve, reject) => {
    const stop = () => sendToCompanion({ type: "run-stop", runId });
    const finish = (work: () => void) => {
      off();
      offGone();
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", aborted);
      work();
    };
    const aborted = () => { stop(); finish(() => reject(new DOMException("Stopped", "AbortError"))); };
    const off = onCompanionControl((message) => {
      if (message.type === "paired") { stop(); return finish(() => reject(new Error(RESTARTED))); }
      if (message.type !== "run" || message.runId !== runId) return;
      const event = message.event as RunEvent;
      if (event.kind !== "end") return;
      finish(() => (event.ok ? resolve(event.text) : event.text === STILL_BUSY ? reject(new Error(STILL_BUSY)) : reject(new Error(problemWords(claudeProblem(event.text, { signedOut: event.signedOut }))))));
    });
    const offGone = onBridgeGone(() => finish(() => reject(new Error(problemWords({ kind: "connection-lost" })))));
    const timer = window.setTimeout(() => { stop(); finish(() => reject(new Error("That took too long to watch. Run it again."))); }, LIMIT_MS);
    signal?.addEventListener("abort", aborted);
    if (signal?.aborted) return aborted();
    if (!sendToCompanion({ type: "blind-start", runId, task, text, images, model: usePanel.getState().model })) finish(() => reject(new Error("I need Claude to watch it. Connect Claude first.")));
  });
}

export interface ViewerResult {
  readonly watch: FirstWatch;
  /** The brief's angle, to stand beside what the viewer got. Never sent to the viewer. */
  readonly meant?: string;
  readonly matches: boolean | null;
  readonly findings: Finding[];
  readonly numbers: TasteNumbers;
}

export async function runFirstWatch(project: Project, sound: SoundReport | null, measured: Measured | null = null, options: { signal?: AbortSignal; onStep?: (step: "frames" | "watching" | "comparing") => void } = {}): Promise<ViewerResult> {
  const blocked = watchBlocked();
  if (blocked) throw new Error(blocked);
  options.onStep?.("frames");
  const before = measured ?? await measureLook(project);
  const { pack, images } = await gatherWatch(project, sound);
  options.onStep?.("watching");
  const watch = readFirstWatch(await askBlind("first-watch", watchText(pack), images, options.signal), pack.seconds);
  const meant = project.videoPlan?.plan.brief?.angle?.text.trim() || undefined;
  let matches: boolean | null = null;
  if (meant) {
    options.onStep?.("comparing");
    // A second blind run that sees two sentences: the viewer has already answered, so the angle cannot colour its view.
    const verdict = await askBlind("same-idea", `The maker meant: ${meant}\nThe viewer understood: ${watch.about}`, [], options.signal).catch(() => "");
    const same = /"same"\s*:\s*(true|false)/.exec(verdict)?.[1];
    matches = same === undefined ? null : same === "true";
  }
  // Words written into the footage are measured too, now that somebody has read them.
  const read = readTexts(watch, before.input.texts, before.input.captions);
  const again = read.texts.length || read.captions.length || before.input.shots.some((shot) => shot.inside) ? measureTaste({ ...before.input, shots: seenShots(before.input.shots, watch), texts: [...before.input.texts, ...read.texts], captions: [...before.input.captions, ...read.captions] }) : before;
  const found = [...again.findings, ...before.made].filter((finding) => insideVideo(finding, pack.seconds));
  const findings = [...fewer(found), ...viewerFindings(watch, pack.seconds, { ...(meant ? { meant } : {}), matches, words: pack.words, measured: found }).filter((finding) => insideVideo(finding, pack.seconds))]
    .sort((a, b) => Number(b.top ?? false) - Number(a.top ?? false) || a.at - b.at);
  return { watch, ...(meant ? { meant } : {}), matches, findings, numbers: again.numbers };
}
