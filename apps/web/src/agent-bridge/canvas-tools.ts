/** The canvas for the agent: its size, set from a ratio or from a width and a height. */
import { readCanvas, setCanvas, type CanvasRequest } from "../services/canvas-edit";
import { CANVAS_RATIOS } from "../services/canvas";
import { useProjectStore } from "../stores/project-store";
import { runCutBuild } from "../video-plan/plan-build-apply";
import type { AgentResult } from "./session";

export const CANVAS_TOOLS = new Set(["edit_canvas"]);

const fail = (text: string): AgentResult => ({ text, isError: true });
const RATIO_IDS = CANVAS_RATIOS.filter((entry) => entry.id !== "custom").map((entry) => entry.id as string);

export async function handleCanvasTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (tool === "edit_canvas") return editCanvas(input);
  return fail(`Not done. Unknown tool ${tool}.`);
}

async function editCanvas(input: Record<string, unknown>): Promise<AgentResult> {
  if (!useProjectStore.getState().hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  const ratio = typeof input.ratio === "string" ? input.ratio : undefined;
  const width = typeof input.width === "number" ? input.width : undefined;
  const height = typeof input.height === "number" ? input.height : undefined;
  let request: CanvasRequest;
  if (width !== undefined || height !== undefined) {
    if (width === undefined || height === undefined) return fail("Not done. Pass both width and height, or a ratio.");
    request = { width, height };
  } else if (ratio && RATIO_IDS.includes(ratio)) {
    request = { ratio: ratio as Exclude<CanvasRequest["ratio"], "custom" | undefined> };
  } else {
    const now = readCanvas();
    return fail(`Not done. Pass a ratio (${RATIO_IDS.join(", ")}) or a width and a height. The canvas is ${now.size.width}×${now.size.height}.`);
  }
  const result = await setCanvas(request);
  if (!result.ok) return fail(`Not done. ${result.message}`);
  const label = `${result.size.width}×${result.size.height}`;
  if (!result.changed) return { text: `Done. The canvas was already ${label}. Nothing changed.` };
  // A cut made from the plan is laid out line by line for the old frame: lay it out again for the new one, by each
  // line's plan layout, so a ratio change never leaves letterboxed or side-by-side shots behind.
  const project = useProjectStore.getState().project;
  const clips = project.timeline.tracks.reduce((n, track) => n + track.clips.length, 0);
  const built = Object.keys(project.videoPlan?.built?.lines ?? {}).length > 0;
  if (built) {
    const rebuilt = await runCutBuild({ track: false, description: "Lay out the cut for the new canvas" });
    if (rebuilt.ok) {
      const placed = rebuilt.result.lines.filter((line) => line.status === "placed").length;
      return { text: `Done. The canvas is now ${label}, and the ${placed} lines of the cut were laid out again for it by their plan layouts (two undo steps). ${clips} clips are on the timeline. Look at a frame to check the framing.` };
    }
    return { text: `Done. The canvas is now ${label}, but the cut was not laid out again: ${rebuilt.error} ${clips} clips are on the timeline and keep their place, so look at each line's framing.` };
  }
  return { text: `Done. The canvas is now ${label}. It is one undo step. ${clips === 0 ? "The timeline is empty." : `The ${clips} clips on the timeline keep their place; look at a frame to check the framing.`}` };
}
