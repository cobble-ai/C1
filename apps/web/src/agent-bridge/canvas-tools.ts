/** The canvas for the agent: its size, set from a ratio or from a width and a height. */
import { readCanvas, setCanvas, type CanvasRequest } from "../services/canvas-edit";
import { CANVAS_RATIOS } from "../services/canvas";
import { useProjectStore } from "../stores/project-store";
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
  return {
    text: result.changed
      ? `Done. The canvas is now ${label}. It is one undo step. The clips keep their place; look at a frame to check the framing.`
      : `Done. The canvas was already ${label}. Nothing changed.`,
  };
}
