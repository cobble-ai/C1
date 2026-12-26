/**
 * Prompt 25, part 1b in the app: gather what a viewer gets, and ask an agent that knows nothing else. The run is
 * started by the bridge with no tools and no memory (see BlindStart): it cannot read the plan, so nothing here has to
 * trust it not to.
 */
import { insideVideo, madeFindings, readFirstWatch, viewerFindings, watchText, watchTimes, type Finding, type FirstWatch, type Project, type SoundReport, type WatchPack } from "@openreel/core";
import type { BlindTask, RunEvent } from "@openreel/agent-bridge";
import { getBridgeSnapshot, onCompanionControl, sendToCompanion } from "../agent-bridge/client";
import { onBridgeGone } from "../agent-bridge/bridge-gone";
import { claudeProblem, problemWords } from "../services/plain-errors";
import { bridgeBehind, usePanel } from "../agent-bridge/agent-panel";
import { captureFrames } from "../agent-bridge/session";
import { cutWords } from "../agent-bridge/style-cut";
import { useTimelineStore } from "../stores/timeline-store";
import { getPlaybackBridge } from "../bridges/playback-bridge";
import { contentSeconds } from "./sound";

export interface WatchImage {
  mimeType: string;
  data: string;
}

/** What the viewer gets, and nothing else: no project name, plan, script, brief or chat. */
export async function gatherWatch(project: Project, sound: SoundReport | null): Promise<{ pack: WatchPack; images: WatchImage[] }> {
  const seconds = contentSeconds(project);
  if (!(seconds > 0)) throw new Error("There is nothing on the timeline to watch yet.");
  const before = useTimelineStore.getState().playheadPosition;
  const { frames, error } = await captureFrames(watchTimes(seconds), undefined, 360);
  void getPlaybackBridge().seek(before);
  useTimelineStore.getState().seekTo(before);
  if (error || !frames.length) throw new Error("The frames could not be read. Open the video in the editor, then run it again.");
  const kept = frames.flatMap(({ time, canvas }) => {
    const data = canvas.toDataURL("image/jpeg", 0.7).split(",")[1];
    return data ? [{ time, data }] : [];
  });
  return {
    pack: {
      seconds,
      frames: kept.map((frame) => frame.time),
      words: [...cutWords(project)].sort((a, b) => a.start - b.start).map(({ text, start, end }) => ({ text, start, end })),
      captions: (project.timeline.subtitles ?? []).filter((cue) => cue.text.trim()).map((cue) => ({ start: cue.startTime, end: cue.endTime, text: cue.text })),
      sound,
    },
    images: kept.map((frame) => ({ mimeType: "image/jpeg", data: frame.data })),
  };
}

const LIMIT_MS = 4 * 60_000;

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

/** One blind run: its answer, or an error in plain words. */
export function askBlind(task: BlindTask, text: string, images: WatchImage[] = [], signal?: AbortSignal): Promise<string> {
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
      if (message.type === "paired") return finish(() => reject(new Error("The bridge restarted while I was watching. Run it again.")));
      if (message.type !== "run" || message.runId !== runId) return;
      const event = message.event as RunEvent;
      if (event.kind !== "end") return;
      finish(() => (event.ok ? resolve(event.text) : reject(new Error(problemWords(claudeProblem(event.text, { signedOut: event.signedOut }))))));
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
}

export async function runFirstWatch(project: Project, sound: SoundReport | null, options: { signal?: AbortSignal; onStep?: (step: "frames" | "watching" | "comparing") => void } = {}): Promise<ViewerResult> {
  const blocked = watchBlocked();
  if (blocked) throw new Error(blocked);
  options.onStep?.("frames");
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
  const findings = viewerFindings(watch, pack.seconds, { ...(meant ? { meant } : {}), matches, words: pack.words }).filter((finding) => insideVideo(finding, pack.seconds));
  // What can be measured is measured: made clips too small, too short, or over the face (prompt 27).
  const { lookAtMade } = await import("../agent-bridge/made-clips");
  findings.push(...madeFindings(await lookAtMade(project)));
  return { watch, ...(meant ? { meant } : {}), matches, findings };
}
