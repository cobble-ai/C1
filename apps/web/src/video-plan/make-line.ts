/** "Make it" on the placeholder timeline (prompt 27): a graphic shot is made instead of filmed, and fills its card. */
import { useMemo } from "react";
import type { CodeOverlay, PreviewCard } from "@openreel/core";
import { usePanel } from "../agent-bridge/agent-panel";
import { agentReady } from "./script-context";
import { useCanvasAsk } from "./canvas/canvas-changes";
import { useVideoPlan } from "./plan-commands";

/** The made graphic of a line, as long as its card. */
export function useMadeForLine(lineId: string | undefined, seconds: number): CodeOverlay | undefined {
  const spec = useVideoPlan()?.made?.[lineId ?? ""];
  return useMemo(() => (spec ? { ...spec, start: 0, duration: Math.max(0.3, seconds) } : undefined), [spec, seconds]);
}

/** Ask Claude for the graphic (or, once made, put the start of a change in the chat box). False when no agent is there. */
export function makeLine(card: Pick<PreviewCard, "lineId" | "label" | "text" | "shotNote" | "seconds"> & { made?: CodeOverlay }): boolean {
  if (card.made) {
    useCanvasAsk.getState().put(`Change the made clip ${card.made.id} (${card.made.made?.name}): `);
    return true;
  }
  if (!agentReady() || usePanel.getState().running()) return false;
  usePanel.getState().send(`Make the graphic for ${card.label === "Hook" ? "the hook" : card.label === "End" ? "the end" : `line ${card.label}`} (lineId ${card.lineId}). The shot is “${card.shotNote ?? ""}”${card.text ? ` and the line says “${card.text}”` : ""}. It is on screen for about ${card.seconds.toFixed(1)} s. Use make_clip with that lineId, and look at it before you say it is done. If it needs a number I haven't given you, ask me.`);
  return true;
}
