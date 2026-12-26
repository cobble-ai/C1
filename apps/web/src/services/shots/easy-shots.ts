/**
 * At the Shots stage every line gets one thing to film besides the face, easy to do right there (prompt 31). The
 * person's own Claude suggests them once for a script; without it nothing is shown.
 */
import { easyShotsKey, easyShotsText, readEasyShots, type EasyShot, type ProjectVideoPlan } from "@openreel/core";
import { useEffect } from "react";
import { create } from "zustand";
import { useProjectStore } from "../../stores/project-store";
import { planAction, planState, runPlanActions } from "../../video-plan/plan-commands";
import { claudeHere } from "./shot-log";

export const useEasyShotsRun = create<{ asking: string | null }>(() => ({ asking: null }));
const asked = new Set<string>();

export async function suggestEasyShots(): Promise<void> {
  const { id } = useProjectStore.getState().project;
  const lines = planState()?.plan.lines ?? [];
  const key = easyShotsKey(lines);
  if (planState()?.easyShots?.key === key || asked.has(id + key) || !lines.some((line) => line.text.trim()) || !(await claudeHere())) return;
  asked.add(id + key);
  useEasyShotsRun.setState({ asking: id });
  try {
    const { askBlind } = await import("../../cut-review/first-watch-run");
    const shots = readEasyShots(await askBlind("easy-shots", easyShotsText(lines)), lines);
    // Another video was opened, or the script went on, while it was being thought about.
    if (!shots?.length || useProjectStore.getState().project.id !== id || easyShotsKey(planState()?.plan.lines ?? []) !== key) return;
    await runPlanActions("Suggest shots to film", [planAction("plan/setState", { patch: { easyShots: { key, shots } } })]);
  } catch (error) {
    console.warn("[cobble] no easy shots:", error);
  } finally {
    useEasyShotsRun.setState({ asking: null });
  }
}

/** The suggestions for the script on screen, asked for once it has been still for a moment. */
export function useEasyShots(state: ProjectVideoPlan | undefined): { shots: readonly EasyShot[]; asking: boolean } {
  const projectId = useProjectStore((s) => s.project.id);
  const asking = useEasyShotsRun((s) => s.asking === projectId);
  const key = easyShotsKey(state?.plan.lines ?? []);
  useEffect(() => {
    const timer = window.setTimeout(() => void suggestEasyShots(), 1200);
    return () => window.clearTimeout(timer);
  }, [projectId, key]);
  // A line that was reworded keeps its suggestion until there is a new one; a line that is gone doesn't.
  const lines = state?.plan.lines ?? [];
  return { shots: (state?.easyShots?.shots ?? []).filter((shot) => lines.some((line) => line.id === shot.lineId)), asking };
}
