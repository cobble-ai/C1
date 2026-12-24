import { beforeEach, describe, expect, it } from "vitest";
import { emptyPlanState, emptyVideoPlan, makePlanLine, type ProjectVideoPlan } from "@openreel/core";
import { useProjectStore } from "../../stores/project-store";
import { planAction, planState, runPlanActions } from "../plan-commands";
import { handleCanvasCall, useCanvasAsk } from "./canvas-changes";
import { buildCanvasData } from "./canvas-data";
import { CANVAS_CSP, CANVAS_LOCKDOWN, CANVAS_SANDBOX, HOLDER_CSP, HOLDER_DOCUMENT, canvasDocument, canvasHtmlProblem } from "./canvas-runtime";
import {
  canvasesNow,
  canvasHtml,
  createCanvas,
  deleteCanvas,
  duplicateCanvas,
  redoCanvas,
  resetCanvasSteps,
  restoreDeleted,
  saveAsMyTemplate,
  undoCanvas,
  updateCanvas,
  useMyTemplates,
  useViewOffers,
  viewOfferContext,
} from "./canvas-store";
import { checkCanvasCall, lineDoneKey } from "./canvas-validate";
import { CANVAS_TEMPLATES } from "./templates";

const RATE = { wordsPerSecond: 2.5, source: "default" as const, clips: 0, words: 0 };

const plan = (): ProjectVideoPlan => emptyPlanState({
  ...emptyVideoPlan("written"),
  lines: [
    makePlanLine({ role: "hook", text: "Sixteen days, shipped", editedByPerson: true }, "a"),
    makePlanLine({ text: "I cut accounts and pricing", layout: "screen-only", shotNote: "deleting the folder" }, "b"),
    makePlanLine({ role: "end", text: "What would you cut" }, "c"),
  ],
});

async function freshPlan() {
  useProjectStore.setState({ hasOpenProject: true });
  const { planCanvases: _c, ...project } = useProjectStore.getState().project;
  useProjectStore.setState({ project });
  resetCanvasSteps();
  useMyTemplates.setState({ templates: [] });
  useViewOffers.setState({ offered: [] });
  await runPlanActions("Test plan", [planAction("plan/set", { plan: plan().plan, matches: [] })]);
}

beforeEach(freshPlan);

describe("what a canvas may ask for", () => {
  const state = () => planState();
  it("takes the four calls, well formed, about lines that exist", () => {
    expect(checkCanvasCall("updateLine", { id: "a", patch: { text: "New words" } }, state()).ok).toBe(true);
    expect(checkCanvasCall("setShot", { lineId: "b", shot: { layout: "face-full", done: true } }, state()).ok).toBe(true);
    expect(checkCanvasCall("reorder", { ids: ["c", "a", "b"] }, state()).ok).toBe(true);
    expect(checkCanvasCall("ask", { text: "Make the hook shorter" }, state()).ok).toBe(true);
  });

  it.each([
    ["an unknown call", "deleteLine", { id: "a" }],
    ["no payload", "updateLine", null],
    ["a payload that is a string", "setShot", "b"],
    ["a line that does not exist", "updateLine", { id: "zzz", patch: { text: "x" } }],
    ["an empty patch", "updateLine", { id: "a", patch: {} }],
    ["a field a canvas cannot change", "updateLine", { id: "a", patch: { editedByPerson: false } }],
    ["an extra key", "updateLine", { id: "a", patch: { text: "x" }, sneaky: 1 }],
    ["words that are not words", "updateLine", { id: "a", patch: { text: 42 } }],
    ["words that are too long", "updateLine", { id: "a", patch: { text: "x".repeat(601) } }],
    ["a role that is not one", "updateLine", { id: "a", patch: { role: "intro" } }],
    ["a layout that is not one", "setShot", { lineId: "b", shot: { layout: "split-screen" } }],
    ["done that is not true or false", "setShot", { lineId: "b", shot: { done: "yes" } }],
    ["a reorder missing a line", "reorder", { ids: ["a", "b"] }],
    ["a reorder with a line twice", "reorder", { ids: ["a", "a", "b"] }],
    ["a reorder with a line that is not there", "reorder", { ids: ["a", "b", "x"] }],
    ["a reorder that is not a list", "reorder", { ids: "a,b,c" }],
    ["an empty ask", "ask", { text: "   " }],
    ["a long ask", "ask", { text: "x".repeat(501) }],
    ["a prototype trick", "updateLine", JSON.parse('{"id":"a","patch":{"__proto__":{"text":"x"}}}')],
  ])("refuses %s, and nothing changes", async (_name, type, payload) => {
    const before = JSON.stringify(planState());
    expect(checkCanvasCall(type, payload, state()).ok).toBe(false);
    const reply = await handleCanvasCall(type, payload, true);
    expect(reply.ok).toBe(false);
    expect(reply.error).toBeTruthy();
    expect(JSON.stringify(planState())).toBe(before);
  });

  it("changes nothing without the person's own click or key, even for a good call", async () => {
    const before = JSON.stringify(planState());
    const reply = await handleCanvasCall("updateLine", { id: "b", patch: { text: "Sneaky" } }, false);
    expect(reply).toEqual({ ok: false, error: expect.stringContaining("click or type") });
    expect(JSON.stringify(planState())).toBe(before);
  });
});

describe("plan to canvas and back", () => {
  it("sends the plan with lengths, start times, rolls and done ticks", () => {
    const project = useProjectStore.getState().project;
    const data = buildCanvasData({ canvas: { id: "cv", title: "Board" }, project, rate: RATE, theme: "light" });
    expect(data.lines.map((l) => [l.label, l.roll, l.start])).toEqual([["Hook", "a", 0], ["1", "b", 1.2], ["End", "a", 3.2]]);
    expect(data.lines[0].seconds).toBe(1.2);
    expect(data.totalSeconds).toBe(4.8);
    expect(data.lines[0].yours).toBe(true);
    expect(data.layouts).toHaveLength(6);
    expect(data.theme).toBe("light");
  });

  it("a canvas edit changes the plan as one undo step, and undo puts it back", async () => {
    expect((await handleCanvasCall("updateLine", { id: "b", patch: { text: "I cut everything" } }, true)).ok).toBe(true);
    expect(planState()!.plan.lines[1]).toMatchObject({ text: "I cut everything", editedByPerson: true });
    await useProjectStore.getState().undo();
    expect(planState()!.plan.lines[1]).toMatchObject({ text: "I cut accounts and pricing", editedByPerson: false });
  });

  it("reorder, a new shot and a done tick each go to the plan and undo", async () => {
    await handleCanvasCall("reorder", { ids: ["a", "c", "b"] }, true);
    expect(planState()!.plan.lines.map((l) => l.id)).toEqual(["a", "c", "b"]);
    await handleCanvasCall("setShot", { lineId: "b", shot: { layout: "broll-over-voice", shotNote: "laptop closing" } }, true);
    expect(planState()!.plan.lines.find((l) => l.id === "b")).toMatchObject({ layout: "broll-over-voice", shotNote: "laptop closing" });
    await handleCanvasCall("setShot", { lineId: "a", shot: { done: true } }, true);
    expect(planState()!.checklist?.[lineDoneKey("a")]).toBe(true);
    const data = buildCanvasData({ canvas: { id: "cv", title: "x" }, project: useProjectStore.getState().project, rate: RATE, theme: "dark" });
    expect(data.lines.find((l) => l.id === "a")!.done).toBe(true);
    await useProjectStore.getState().undo();
    expect(planState()!.checklist?.[lineDoneKey("a")]).toBeFalsy();
    await useProjectStore.getState().undo();
    await useProjectStore.getState().undo();
    await useProjectStore.getState().undo();
    expect(planState()!.plan.lines.map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect(planState()!.plan.lines[1].layout).toBe("screen-only");
  });

  it("ask only puts words in the chat box", async () => {
    const before = JSON.stringify(planState());
    await handleCanvasCall("ask", { text: "Make line 2 punchier" }, true);
    expect(useCanvasAsk.getState().fill?.text).toBe("Make line 2 punchier");
    expect(JSON.stringify(planState())).toBe(before);
  });
});

describe("canvases on the project", () => {
  it("are made from a template or HTML, saved on the project, and not on the plan's undo", async () => {
    const made = createCanvas({ template: "storyboard" }, false);
    expect("canvas" in made && made.canvas.title).toBe("Storyboard");
    expect(useProjectStore.getState().project.planCanvases).toHaveLength(1);
    expect(createCanvas({ title: "Mine", html: "<p>hi</p>" }, false)).toHaveProperty("canvas");
    expect(createCanvas({ template: "nope" }, false)).toEqual({ error: expect.stringContaining("no template") });
    expect(createCanvas({ html: "  " }, false)).toHaveProperty("error");
    expect(createCanvas({ template: "storyboard", html: "<p/>" }, false)).toHaveProperty("error");
    // Undoing a plan edit leaves the canvases alone.
    await handleCanvasCall("updateLine", { id: "b", patch: { text: "Changed" } }, true);
    await useProjectStore.getState().undo();
    expect(canvasesNow()).toHaveLength(2);
  });

  it("have their own undo: rename and a new page undo and redo, separately from the plan", () => {
    const made = createCanvas({ template: "film-view" }, false);
    if (!("canvas" in made)) throw new Error(made.error);
    const id = made.canvas.id;
    updateCanvas(id, { title: "Shoot day" });
    updateCanvas(id, { html: "<p>own</p>" });
    expect(canvasesNow()[0]).toMatchObject({ title: "Shoot day", html: "<p>own</p>" });
    expect(canvasesNow()[0].template).toBeUndefined();
    expect(undoCanvas(id)).toBe(true);
    expect(canvasesNow()[0]).toMatchObject({ title: "Shoot day", template: "film-view" });
    expect(undoCanvas(id)).toBe(true);
    expect(canvasesNow()[0].title).toBe("Film view");
    expect(undoCanvas(id)).toBe(false);
    expect(redoCanvas(id)).toBe(true);
    expect(canvasesNow()[0].title).toBe("Shoot day");
  });

  it("duplicate and delete, and a delete can be undone", () => {
    const made = createCanvas({ template: "timeline" }, false);
    if (!("canvas" in made)) throw new Error(made.error);
    duplicateCanvas(made.canvas.id);
    expect(canvasesNow().map((c) => c.title)).toEqual(["Timeline", "Timeline copy"]);
    deleteCanvas(made.canvas.id);
    expect(canvasesNow().map((c) => c.title)).toEqual(["Timeline copy"]);
    restoreDeleted();
    expect(canvasesNow().map((c) => c.title)).toEqual(["Timeline", "Timeline copy"]);
  });

  it("save as my template keeps the page for the next video, which gets its own copy", async () => {
    const made = createCanvas({ title: "Checklist", html: "<ul id=x></ul>" }, false);
    if (!("canvas" in made)) throw new Error(made.error);
    const saved = saveAsMyTemplate(made.canvas.id);
    if (!("template" in saved)) throw new Error(saved.error);
    expect(saved.template.id.startsWith("mine:")).toBe(true);
    // Video 2: a new project, the template is there, and a canvas made from it has the page.
    const { planCanvases: _c, ...project } = useProjectStore.getState().project;
    useProjectStore.setState({ project: { ...project, id: "video-2" } });
    expect(canvasesNow()).toHaveLength(0);
    const second = createCanvas({ template: saved.template.id }, false);
    if (!("canvas" in second)) throw new Error(second.error);
    expect(second.canvas).toMatchObject({ title: "Checklist", html: "<ul id=x></ul>" });
    useMyTemplates.getState().remove(saved.template.id);
    expect(canvasHtml(canvasesNow()[0])).toBe("<ul id=x></ul>");
  });

  it("the templates are there, and each is a page that uses the API", () => {
    expect(CANVAS_TEMPLATES.map((t) => t.id)).toEqual(["shot-list", "storyboard", "film-view", "timeline", "phone-preview", "compare", "review", "knows"]);
    for (const template of CANVAS_TEMPLATES) {
      expect(template.html, template.id).toContain("cobble.onData");
      expect(template.html, template.id).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
      expect(template.html, template.id).not.toMatch(/\bfetch\(|WebSocket|localStorage|XMLHttpRequest/);
    }
  });

  it("offers a storyboard or Film view once, after the shots, when there is no view", () => {
    expect(viewOfferContext("p1", "script")).toBe("");
    expect(viewOfferContext("p1", "shots")).toContain("Want a storyboard or a Film view for the shoot?");
    expect(viewOfferContext("p1", "shots")).toBe("");
    createCanvas({ template: "storyboard" }, false);
    expect(viewOfferContext("p2", "shots")).toBe("");
  });
});

describe("the sandbox", () => {
  it("runs with scripts only, and a CSP with no network", () => {
    expect(CANVAS_SANDBOX).toBe("allow-scripts");
    expect(CANVAS_CSP).toContain("default-src 'none'");
    expect(CANVAS_CSP).toContain("connect-src 'none'");
    expect(CANVAS_CSP).toContain("img-src blob: data:");
    expect(CANVAS_CSP).not.toMatch(/https?:|\*/);
  });

  it("puts the CSP before anything of the canvas's, and drops a canvas's own base or http-equiv", () => {
    const doc = canvasDocument('<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><base href="https://x.example/"></head><body><p>hi</p></body></html>');
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<p>hi</p>"));
    expect(doc.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(doc).not.toContain("<base");
    expect(doc).not.toContain("default-src *");
  });

  it("prompt 23: the holder's CSP stops navigation (frame-src 'none'), and the lockdown runs before the runtime", () => {
    expect(HOLDER_CSP).toContain("frame-src 'none'");
    expect(HOLDER_DOCUMENT).toContain(HOLDER_CSP);
    expect(HOLDER_DOCUMENT).not.toContain("<script");
    const doc = canvasDocument("<p>hi</p>");
    expect(doc.indexOf(CANVAS_LOCKDOWN)).toBeGreaterThan(0);
    expect(doc.indexOf(CANVAS_LOCKDOWN)).toBeLessThan(doc.indexOf("window.parent.parent"));
    expect(CANVAS_LOCKDOWN).toMatch(/RTC/);
  });

  it("prompt 23: frames, plug-ins and declarative shadow roots in a canvas's markup are refused, and neutralised if saved", () => {
    for (const html of ['<iframe srcdoc="x"></iframe>', "<IFRAME src=a>", "<svg><foreignObject><frame></foreignObject></svg>", "<object data=x>", "<embed src=x>", "<fencedframe>"]) {
      expect(canvasHtmlProblem(html)).toMatch(/can't hold frames/);
      expect(canvasDocument(html).split("<body>")[1]).not.toMatch(/<(iframe|frame|object|embed|fencedframe)\b/i);
    }
    expect(canvasHtmlProblem('<div><template shadowrootmode="open"><p>x</p></template></div>')).toMatch(/shadow roots/);
    expect(canvasDocument('<template shadowroot = "open"></template>').split("<body>")[1]).not.toMatch(/shadowroot\s*=/i);
    // Words are fine.
    expect(canvasHtmlProblem("<p>an iframe, an object and a frame of mind</p>")).toBe("");
    expect(createCanvas({ title: "Framed", html: '<iframe srcdoc="x"></iframe>' })).toEqual({ error: "Views can't hold frames or plug-ins (iframe, frame, object, embed)." });
  });
});
