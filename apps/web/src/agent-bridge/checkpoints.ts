/**
 * Chat checkpoints (prompt 24): every message the person sends saves everything the agent can change, so Retry and
 * Edit can go back to it, and a message's versions can each come back as they were.
 *   - Plan: the brief, angle, format, script and shots (project.videoPlan) and the views (project.planCanvases).
 *   - Editor: the cut in front (its timeline, titles and graphics) with its undo steps.
 *   - The chat's standing asks.
 * Kept in memory for the page's life; the plan and views part is also kept per project in localStorage, so a
 * checkpoint outlives a reload (then without the cut's undo steps, which are too big to keep).
 */
import type { ProjectVideoPlan } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import type { PlanCanvas } from "../video-plan/canvas/canvas-types";
import { useStandingAsks, type StandingAsk } from "../video-plan/standing-asks";
import { captureFrontCut, restoreFrontCut } from "./version-timeline";

export interface Checkpoint {
  at: number;
  projectId: string;
  plan: ProjectVideoPlan | null;
  canvases: PlanCanvas[];
  asks: StandingAsk[];
  /** The cut with its undo steps (memory only). */
  cut?: unknown;
  /** How many undo steps there were, to count the person's own edits made since. */
  undoDepth: number;
}

const memory = new Map<string, Checkpoint>();
const KEY = (projectId: string) => `cobble-chat-checkpoints:${projectId}`;
const KEEP = 40;

function stored(projectId: string): Record<string, Omit<Checkpoint, "cut">> {
  try {
    return JSON.parse(localStorage.getItem(KEY(projectId)) ?? "{}") as Record<string, Omit<Checkpoint, "cut">>;
  } catch {
    return {};
  }
}

function persist(id: string, checkpoint: Checkpoint): void {
  const { cut: _cut, ...light } = checkpoint;
  try {
    const all = stored(checkpoint.projectId);
    all[id] = light;
    const ids = Object.keys(all).sort((a, b) => all[a].at - all[b].at);
    for (const old of ids.slice(0, Math.max(0, ids.length - KEEP))) delete all[old];
    localStorage.setItem(KEY(checkpoint.projectId), JSON.stringify(all));
  } catch {
    // Storage is full or off: the checkpoint holds until the page closes.
  }
}

/** Everything the agent can change, now. */
export function snapshotNow(withCut = true): Checkpoint {
  const state = useProjectStore.getState();
  const project = state.project;
  let cut: unknown;
  if (withCut) {
    try { cut = captureFrontCut(); } catch { cut = undefined; }
  }
  return {
    at: Date.now(),
    projectId: project.id,
    plan: project.videoPlan ? structuredClone(project.videoPlan) : null,
    canvases: structuredClone([...(project.planCanvases ?? [])]) as PlanCanvas[],
    asks: structuredClone(useStandingAsks.getState().byProject[project.id] ?? []),
    cut,
    undoDepth: state.actionExecutor.getHistory().getHistoryEntries().length,
  };
}

/** Save a checkpoint under an id (a message's card id, or "end:<id>" for a version's last state). */
export function saveCheckpoint(id: string, checkpoint: Checkpoint = snapshotNow()): Checkpoint {
  memory.set(id, checkpoint);
  persist(id, checkpoint);
  return checkpoint;
}

export function checkpointOf(id: string, projectId = useProjectStore.getState().project.id): Checkpoint | undefined {
  return memory.get(id) ?? (stored(projectId)[id] as Checkpoint | undefined);
}

/**
 * How many edits the person made by hand since the checkpoint: undo steps added since that are not the agent's own
 * (the agent's calls are grouped as "agent-<run>"). Unknown (0) when the undo steps were reset since.
 */
export function handEditsSince(checkpoint: Checkpoint): number {
  const entries = useProjectStore.getState().actionExecutor.getHistory().getHistoryEntries();
  if (entries.length < checkpoint.undoDepth) return 0;
  const since = entries.slice(checkpoint.undoDepth);
  const groups = new Set<string>();
  let loose = 0;
  for (const entry of since) {
    const group = (entry as { groupId?: string }).groupId;
    if (group?.startsWith("agent-")) continue;
    if (group) groups.add(group);
    else loose += 1;
  }
  return groups.size + loose;
}

/** Put a checkpoint back: the plan, the views, the standing asks and, when it was kept, the cut with its undo steps. */
export function restoreCheckpoint(checkpoint: Checkpoint): void {
  const projectId = useProjectStore.getState().project.id;
  if (checkpoint.projectId !== projectId) return;
  if (checkpoint.cut) restoreFrontCut(checkpoint.cut);
  else useProjectStore.getState().actionExecutor.getHistory().replaceStacks([], []);
  useProjectStore.setState((state) => {
    const { videoPlan: _plan, planCanvases: _canvases, ...rest } = state.project;
    return {
      project: {
        ...rest,
        ...(checkpoint.plan ? { videoPlan: structuredClone(checkpoint.plan) } : {}),
        ...(checkpoint.canvases.length ? { planCanvases: structuredClone(checkpoint.canvases) } : {}),
        modifiedAt: Date.now(),
      } as typeof state.project,
    };
  });
  useStandingAsks.getState().setAll(projectId, structuredClone(checkpoint.asks));
}

/** For tests. */
export function resetCheckpoints(): void {
  memory.clear();
}
