/**
 * A video's canvases: saved on the project (project.planCanvases, beside the plan), with an undo of their own for
 * what is the canvas's (its title and its page), kept here per canvas. Plan changes made in a canvas are plan actions
 * on the editor's undo (canvas-changes.ts). "My templates" live on this device, for every future video.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { PlanCanvas } from "@openreel/core";
import { useProjectStore } from "../../stores/project-store";
import { useScriptView } from "../script-view-store";
import { MAX_CANVAS_HTML, canvasHtmlProblem } from "./canvas-runtime";
import type { MyTemplate } from "./canvas-types";
import { templateById } from "./templates";

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const MAX_TITLE = 60;
const MAX_CANVASES = 30;
const MAX_STEPS = 50;

export const canvasesNow = (): readonly PlanCanvas[] => useProjectStore.getState().project.planCanvases ?? [];
export const useCanvases = (): readonly PlanCanvas[] => useProjectStore((s) => s.project.planCanvases) ?? EMPTY;
const EMPTY: readonly PlanCanvas[] = [];

/** Writes the list on the open project: the project changes, so it is saved with it. Not on the editor's undo. */
function write(next: readonly PlanCanvas[]): void {
  useProjectStore.setState((s) => {
    const { planCanvases: _old, ...rest } = s.project;
    return { project: next.length ? { ...rest, planCanvases: next } : rest };
  });
}

/** Bumped when any canvas's own undo changes, and the last deleted canvas (for its Undo), so the dock redraws. */
export const useCanvasSteps = create<{ v: number; deleted: PlanCanvas | null }>(() => ({ v: 0, deleted: null }));
const bump = () => useCanvasSteps.setState((s) => ({ v: s.v + 1 }));

interface Steps { past: PlanCanvas[]; future: PlanCanvas[] }
/** Each canvas's own undo, this session: earlier versions of its title and page. */
const steps = new Map<string, Steps>();
const stepsOf = (id: string): Steps => {
  let s = steps.get(id);
  if (!s) steps.set(id, (s = { past: [], future: [] }));
  return s;
};

export const cleanTitle = (title: unknown, fallback = "View"): string => {
  const words = typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE) : "";
  return words || fallback;
};

export type Made = { canvas: PlanCanvas } | { error: string };

/** A template canvas (by id: a built-in or mine:…) or a custom one (its own HTML). Opens it. */
export function createCanvas(input: { title?: string; template?: string; html?: string }, open = true): Made {
  if (canvasesNow().length >= MAX_CANVASES) return { error: `A video can have ${MAX_CANVASES} views. Delete one first.` };
  let template = input.template;
  let html = input.html;
  if (template && html) return { error: "Give a template or HTML, not both." };
  if (template) {
    const mine = template.startsWith("mine:") ? useMyTemplates.getState().templates.find((t) => t.id === template) : undefined;
    if (!templateById(template) && !mine) return { error: `There is no template ${template}.` };
    // A saved template is copied in: the canvas keeps working on this video even if the template is deleted later.
    if (mine) { html = mine.html; template = undefined; }
  } else if (typeof html !== "string" || !html.trim()) {
    return { error: "Give a template id or the canvas's HTML." };
  }
  if (html !== undefined && html.length > MAX_CANVAS_HTML) return { error: `The page is too long (at most ${MAX_CANVAS_HTML} characters).` };
  if (html !== undefined && canvasHtmlProblem(html)) return { error: canvasHtmlProblem(html) };
  const now = Date.now();
  const fallback = templateById(input.template)?.title ?? useMyTemplates.getState().templates.find((t) => t.id === input.template)?.title ?? "View";
  const canvas: PlanCanvas = { id: newId("cv"), title: cleanTitle(input.title, fallback), ...(template ? { template } : {}), ...(html !== undefined ? { html } : {}), createdAt: now, updatedAt: now };
  write([...canvasesNow(), canvas]);
  if (open) openCanvas(canvas.id);
  return { canvas };
}

/** Changes a canvas's title and/or page; one step on its own undo. A new page makes a template canvas custom. */
export function updateCanvas(id: string, patch: { title?: string; html?: string }): Made {
  const list = canvasesNow();
  const was = list.find((c) => c.id === id);
  if (!was) return { error: "There is no view with that id." };
  if (patch.html !== undefined && (typeof patch.html !== "string" || !patch.html.trim())) return { error: "The page is empty." };
  if (patch.html !== undefined && patch.html.length > MAX_CANVAS_HTML) return { error: `The page is too long (at most ${MAX_CANVAS_HTML} characters).` };
  if (patch.html !== undefined && canvasHtmlProblem(patch.html)) return { error: canvasHtmlProblem(patch.html) };
  const next: PlanCanvas = {
    ...was,
    ...(patch.title !== undefined ? { title: cleanTitle(patch.title, was.title) } : {}),
    ...(patch.html !== undefined ? { html: patch.html, template: undefined } : {}),
    updatedAt: Date.now(),
  };
  if (next.template === undefined) delete (next as { template?: string }).template;
  const s = stepsOf(id);
  s.past = [...s.past, was].slice(-MAX_STEPS);
  s.future = [];
  write(list.map((c) => (c.id === id ? next : c)));
  bump();
  return { canvas: next };
}

export const canUndoCanvas = (id: string) => (steps.get(id)?.past.length ?? 0) > 0;
export const canRedoCanvas = (id: string) => (steps.get(id)?.future.length ?? 0) > 0;

function swap(id: string, from: "past" | "future"): boolean {
  const s = steps.get(id);
  const list = canvasesNow();
  const now = list.find((c) => c.id === id);
  const back = s?.[from].at(-1);
  if (!s || !now || !back) return false;
  s[from] = s[from].slice(0, -1);
  s[from === "past" ? "future" : "past"] = [...s[from === "past" ? "future" : "past"], now];
  write(list.map((c) => (c.id === id ? back : c)));
  bump();
  return true;
}
export const undoCanvas = (id: string) => swap(id, "past");
export const redoCanvas = (id: string) => swap(id, "future");

export function duplicateCanvas(id: string): Made {
  const was = canvasesNow().find((c) => c.id === id);
  if (!was) return { error: "There is no view with that id." };
  return createCanvas({ title: `${was.title} copy`, ...(was.template ? { template: was.template } : { html: was.html }) });
}

/** The last deleted canvas, for its Undo. */
let lastDeleted: { canvas: PlanCanvas; index: number } | null = null;
export function deleteCanvas(id: string): boolean {
  const list = canvasesNow();
  const index = list.findIndex((c) => c.id === id);
  if (index < 0) return false;
  lastDeleted = { canvas: list[index], index };
  useCanvasSteps.setState({ deleted: list[index] });
  write(list.filter((c) => c.id !== id));
  const view = useScriptView.getState();
  if (view.tab === "canvas" && view.canvasId === id) view.set({ tab: "script" });
  return true;
}
export function restoreDeleted(): PlanCanvas | null {
  if (!lastDeleted) return null;
  const { canvas, index } = lastDeleted;
  lastDeleted = null;
  useCanvasSteps.setState({ deleted: null });
  const list = [...canvasesNow()];
  list.splice(Math.min(index, list.length), 0, canvas);
  write(list);
  openCanvas(canvas.id);
  return canvas;
}

/** Shows the canvas in the script dock, beside the chat. */
export function openCanvas(id: string): void {
  const { dock, view } = useScriptView.getState();
  useScriptView.setState({ tab: "canvas", canvasId: id, ...(view === "chat" && dock === "closed" ? { dock: "side" } : {}) });
}

/** The page a canvas draws with now: its own, or its template's current one. */
export function canvasHtml(canvas: PlanCanvas): string {
  if (canvas.html !== undefined) return canvas.html;
  return templateById(canvas.template)?.html ?? "<p>This view's template is missing.</p>";
}

interface MyTemplatesState {
  templates: MyTemplate[];
  save: (title: string, html: string) => MyTemplate;
  remove: (id: string) => void;
}

export const MY_TEMPLATES_KEY = "cobble-my-canvas-templates";

export const useMyTemplates = create<MyTemplatesState>()(
  persist(
    (set) => ({
      templates: [],
      save: (title, html) => {
        const template: MyTemplate = { id: newId("mine"), title: cleanTitle(title, "My view"), html, savedAt: Date.now() };
        // newId gives "mine-…"; ids of saved templates read mine:… so they never collide with a built-in.
        const saved = { ...template, id: template.id.replace(/^mine-/, "mine:") };
        set((s) => ({ templates: [...s.templates.filter((t) => t.title !== saved.title), saved].slice(-30) }));
        return saved;
      },
      remove: (id) => set((s) => ({ templates: s.templates.filter((t) => t.id !== id) })),
    }),
    { name: MY_TEMPLATES_KEY, version: 1 },
  ),
);

/** "Save as my template": keeps this canvas's page (a template's page too) for future videos. */
export function saveAsMyTemplate(id: string, title?: string): { template: MyTemplate } | { error: string } {
  const canvas = canvasesNow().find((c) => c.id === id);
  if (!canvas) return { error: "There is no view with that id." };
  return { template: useMyTemplates.getState().save(title ?? canvas.title, canvasHtml(canvas)) };
}

/** Tests only. */
export function resetCanvasSteps(): void {
  steps.clear();
  lastDeleted = null;
  useCanvasSteps.setState({ v: 0, deleted: null });
}

/** Videos Claude already offered a storyboard or Film view for (once per video, after the shots stage). */
export const useViewOffers = create<{ offered: string[]; mark: (projectId: string) => void }>()(
  persist(
    (set) => ({ offered: [], mark: (projectId) => set((s) => ({ offered: [...s.offered.filter((id) => id !== projectId), projectId].slice(-200) })) }),
    { name: "cobble-view-offers", version: 1 },
  ),
);

export const VIEW_OFFER_QUESTION = "Want a storyboard or a Film view for the shoot?";

/** The once-only offer, for the chat's context: only at the shots stage, only when the video has no view yet. */
export function viewOfferContext(projectId: string, stage: string | undefined): string {
  if (stage !== "shots" || canvasesNow().length || useViewOffers.getState().offered.includes(projectId)) return "";
  useViewOffers.getState().mark(projectId);
  return `The shots are planned. Once your reply is done, offer this once with script_offer_choices: question "${VIEW_OFFER_QUESTION}", options Storyboard, Film view, Not now. On Storyboard or Film view, make it with canvas_create (template storyboard or film-view) and look at it with canvas_look.`;
}
