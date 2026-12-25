/**
 * What Cobble is doing, from what is really happening (docs/design K1, K14): the one place that decides the mascot's
 * look, so every screen agrees. `cobbleState` is pure; `useCobble` reads the app and keeps time.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { create } from "zustand";
import { getBridgeSnapshot, subscribeBridge } from "../agent-bridge/client";
import { usePanel, type RunCard } from "../agent-bridge/agent-panel";
import { useProjectStore } from "../stores/project-store";
import { useUIStore } from "../stores/ui-store";
import { useCutBuild } from "../video-plan/plan-build-apply";
import { useScriptUi } from "../video-plan/script-store";
import { useBuddy } from "./buddy/buddy-api";

export type CobbleState = "asleep" | "idle" | "listening" | "thinking" | "working" | "asking" | "done" | "stuck";
export const COBBLE_STATES: readonly CobbleState[] = ["asleep", "idle", "listening", "thinking", "working", "asking", "done", "stuck"];

export interface CobbleFacts {
  /** The bridge is paired, so Cobble can hear and think. */
  awake: boolean;
  /** Clips are being dragged over the window. */
  dragging: boolean;
  /** The person is typing or speaking to Cobble. */
  typing: boolean;
  /** A step is running: an edit, a read, a build, an export. */
  working: boolean;
  /** A message was sent, and no step runs yet. */
  thinking: boolean;
  /** Cobble asked something and waits. */
  asking: boolean;
  /** The last thing failed, and nothing has happened since. */
  stuck: boolean;
  /** Something finished a moment ago. */
  done: boolean;
}

/** Order matters: what the person does with their hands first, then the work, then what it left behind. */
export function cobbleState(facts: CobbleFacts): CobbleState {
  if (facts.dragging) return "listening";
  if (facts.working) return "working";
  if (facts.thinking) return "thinking";
  if (facts.done) return "done";
  if (facts.stuck) return "stuck";
  if (!facts.awake) return "asleep";
  if (facts.typing) return "listening";
  if (facts.asking) return "asking";
  return "idle";
}

/** How long "done" shows before Cobble is idle again. */
export const DONE_MS = 4_000;

/** What the last run in the chat says. A run the person stopped is not a failure. */
export function runFacts(card: RunCard | undefined, now: number): Pick<CobbleFacts, "working" | "thinking" | "stuck" | "done" | "asking"> {
  const none = { working: false, thinking: false, stuck: false, done: false, asking: false };
  if (!card || card.fromTerminal) return { ...none, asking: Boolean(card?.plan && !card.appliedBy) };
  if (card.state === "starting") return { ...none, thinking: true };
  if (card.state === "running") {
    const step = card.steps.some((item) => item.state === "running");
    return { ...none, working: step, thinking: !step };
  }
  if (card.state === "failed" || card.denied) return { ...none, stuck: true };
  return { ...none, done: card.state === "done" && card.endedAt !== undefined && now - card.endedAt < DONE_MS, asking: Boolean(card.plan && !card.appliedBy) };
}

/** Typing, speaking and dragging, noted by the boxes that see them. */
interface Senses { typing: boolean; dragging: boolean }
export const useSenses = create<Senses>(() => ({ typing: false, dragging: false }));
let quiet: ReturnType<typeof setTimeout> | undefined;
/** Call on each change of a box that talks to Cobble. It stops listening two seconds after the last key, or when the box is empty. */
export function heard(text: string): void {
  clearTimeout(quiet);
  const typing = text.trim().length > 0;
  if (useSenses.getState().typing !== typing) useSenses.setState({ typing });
  if (typing) quiet = setTimeout(() => useSenses.setState({ typing: false }), 2_000);
}

let depth = 0;
/** Clips dragged anywhere over the window. Installed once, by the app. */
export function watchDrags(): () => void {
  const files = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes("Files"));
  const set = (dragging: boolean) => { if (useSenses.getState().dragging !== dragging) useSenses.setState({ dragging }); };
  const enter = (event: DragEvent) => { if (files(event)) { depth += 1; set(true); } };
  const leave = (event: DragEvent) => { if (files(event)) { depth = Math.max(0, depth - 1); if (!depth) set(false); } };
  const end = () => { depth = 0; set(false); };
  window.addEventListener("dragenter", enter, true);
  window.addEventListener("dragleave", leave, true);
  window.addEventListener("drop", end, true);
  window.addEventListener("dragend", end, true);
  return () => {
    window.removeEventListener("dragenter", enter, true);
    window.removeEventListener("dragleave", leave, true);
    window.removeEventListener("drop", end, true);
    window.removeEventListener("dragend", end, true);
  };
}

/**
 * Cobble's state now. A screen adds only what it alone knows (`here`): Home's open question, the end screen's finished
 * video. It never decides the look itself.
 */
export function useCobble(here: Partial<CobbleFacts> = {}): CobbleState {
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const last = usePanel((state) => state.cards.at(-1));
  const senses = useSenses();
  const exporting = useUIStore((state) => state.exportState.isExporting);
  const projectId = useProjectStore((state) => state.project.id);
  const build = useCutBuild((state) => state.builds[projectId]?.stage);
  const buddy = useBuddy((state) => state.doing);
  const question = useScriptUi((state) => Boolean(state.question && state.question.projectId === projectId && state.question.answered === undefined)
    || state.offers.some((offer) => offer.projectId === projectId && offer.picked === undefined)
    || state.choices.some((choice) => choice.projectId === projectId && choice.answered === undefined && !choice.replaced));
  const [now, setNow] = useState(() => Date.now());
  const endedAt = last?.endedAt;
  useEffect(() => {
    setNow(Date.now());
    if (endedAt === undefined || Date.now() - endedAt >= DONE_MS) return;
    const timer = window.setTimeout(() => setNow(Date.now()), DONE_MS - (Date.now() - endedAt) + 20);
    return () => window.clearTimeout(timer);
  }, [endedAt]);
  const run = runFacts(last, now);
  const building = build !== undefined && build !== "done" && build !== "failed";
  return cobbleState({
    awake: bridge.status === "paired",
    dragging: senses.dragging,
    typing: senses.typing,
    working: run.working || exporting || building || buddy === "checking" || buddy === "reading",
    thinking: run.thinking || buddy === "thinking",
    asking: run.asking || question,
    stuck: run.stuck || build === "failed",
    done: run.done,
    ...here,
  });
}
