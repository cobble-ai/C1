/**
 * canvas_* (prompt 22): Claude's side of views. A view is made from a template or from Claude's own page, opens beside
 * the chat, and is looked at from inside its sandbox (canvas_look). Never "canvas" in the plain words the person
 * reads: these are views. (CANVAS_TOOLS in session.ts are a different thing: the cut's frame size.)
 */
import { useProjectStore } from "../stores/project-store";
import { lookAtCanvas, liveFrames } from "../video-plan/canvas/canvas-frame";
import { canvasesNow, canvasHtml, createCanvas, updateCanvas, useMyTemplates } from "../video-plan/canvas/canvas-store";
import { CANVAS_TEMPLATES, templateById } from "../video-plan/canvas/templates";
import type { AgentResult } from "./session";

export const VIEW_TOOLS = new Set(["canvas_templates", "canvas_create", "canvas_update", "canvas_read", "canvas_look"]);

const fail = (text: string): AgentResult => ({ text, isError: true });
const str = (value: unknown) => (typeof value === "string" ? value : undefined);

function templates(source: string | undefined): AgentResult {
  const mine = useMyTemplates.getState().templates;
  if (source) {
    const builtIn = templateById(source);
    const saved = mine.find((t) => t.id === source);
    const html = builtIn?.html ?? saved?.html;
    if (!html) return fail(`Not done. There is no template ${source}. Call canvas_templates for the ids.`);
    return { text: `The HTML of ${builtIn?.title ?? saved?.title} (${source}). Change it freely and pass it to canvas_create as html.\n\n${html}` };
  }
  return {
    text: [
      "Built-in views (template ids):",
      ...CANVAS_TEMPLATES.map((t) => `- ${t.id}: ${t.title}. ${t.description}`),
      mine.length ? "\nThe person's own saved views:" : "\nThe person has no saved views yet.",
      ...mine.map((t) => `- ${t.id}: ${t.title}`),
      "\nUse a template when it fits; write your own when none does or when asked. canvas_templates with source returns a template's HTML to start from.",
    ].join("\n"),
  };
}

function read(canvasId: string | undefined, withHtml: boolean | undefined): AgentResult {
  const list = canvasesNow();
  if (!canvasId) {
    if (!list.length) return { text: "This video has no views yet. Make one with canvas_create." };
    return { text: [`${list.length} view${list.length === 1 ? "" : "s"} of this video:`, ...list.map((c) => `- ${c.id}: ${c.title} (${c.template ? `template ${c.template}` : "its own page"})`)].join("\n") };
  }
  const canvas = list.find((c) => c.id === canvasId);
  if (!canvas) return fail("Not done. There is no view with that id. Call canvas_read for the ids.");
  const errors = liveFrames.get(canvas.id)?.errors() ?? [];
  const parts = [`${canvas.id}: ${canvas.title} (${canvas.template ? `template ${canvas.template}` : "its own page"}).`];
  parts.push(errors.length ? `Script errors it reported: ${errors.join(" | ")}` : "No script errors reported.");
  if (withHtml !== false) parts.push("", canvasHtml(canvas));
  return { text: parts.join("\n") };
}

async function look(canvasId: string | undefined, width: unknown): Promise<AgentResult> {
  const canvas = canvasesNow().find((c) => c.id === canvasId);
  if (!canvas) return fail("Not done. There is no view with that id. Call canvas_read for the ids.");
  const w = typeof width === "number" && width >= 320 && width <= 1400 ? Math.round(width) : 720;
  try {
    const { png, errors } = await lookAtCanvas(canvas, w, w < 500 ? 844 : 1000);
    return {
      text: `${canvas.title}, as drawn by the view itself${liveFrames.has(canvas.id) ? " (the one on screen)" : ` at ${w} px wide`}. ${errors.length ? `Script errors: ${errors.join(" | ")}` : "No script errors."}`,
      images: [{ mimeType: "image/png", data: png.split(",")[1] ?? "" }],
    };
  } catch (error) {
    return fail(`Not done. ${error instanceof Error ? error.message : "The view could not be drawn."} Check its script with canvas_read.`);
  }
}

export async function handleViewTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (tool === "canvas_templates") return templates(str(input.source));
  if (!useProjectStore.getState().hasOpenProject) return fail("Not done. Open a video in Cobble first.");
  if (tool === "canvas_read") return read(str(input.canvasId), typeof input.withHtml === "boolean" ? input.withHtml : undefined);
  if (tool === "canvas_look") return look(str(input.canvasId), input.width);
  if (tool === "canvas_create") {
    const made = createCanvas({ title: str(input.title), template: str(input.template), html: str(input.html) });
    if ("error" in made) return fail(`Not done. ${made.error}`);
    return { text: `Done. “${made.canvas.title}” (${made.canvas.id}) is open beside the chat${made.canvas.template ? `, from the ${made.canvas.template} template` : ""}. Look at it with canvas_look before you say it is done.` };
  }
  if (tool === "canvas_update") {
    if (input.title === undefined && input.html === undefined) return fail("Not done. Pass a title, html, or both.");
    const made = updateCanvas(str(input.canvasId) ?? "", { title: str(input.title), html: str(input.html) });
    if ("error" in made) return fail(`Not done. ${made.error}`);
    return { text: `Done. “${made.canvas.title}” changed; the person can undo it in the view. Look at it again with canvas_look.` };
  }
  return fail(`Not done. There is no tool named ${tool}.`);
}
