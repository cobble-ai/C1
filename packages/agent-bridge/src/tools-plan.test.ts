import { afterEach, describe, expect, it } from "vitest";
import { MODE_REFUSALS } from "./protocol";
import { mcpCall, pairedEditor, until, type TestEditor } from "./test-editor";
import { bridgeTools } from "./tools";
import { PLAN_LAYOUTS } from "./tools-plan";

const tool = (name: string) => bridgeTools.find((item) => item.name === name)!;
const EDITS = ["plan_set", "plan_edit_line", "plan_insert_line", "plan_remove_line", "plan_reorder", "plan_set_layout"];
const READS = ["plan_read", "script_offer_choices", "script_suggest_line", "script_check", "read_past_videos", "offer_angles", "offer_formats"];
const READ_ARGS: Record<string, Record<string, unknown>> = {
  script_offer_choices: { question: "Which hook?", options: ["A", "B"] },
  script_suggest_line: { lineId: "l1", text: "x" },
  offer_angles: { cards: [{ title: "A", why: "a" }, { title: "B", why: "b" }] },
  offer_formats: { cards: [{ format: "Storytime", hook: "4 days ago…", length: "about 40 s", source: "common" }, { format: "Time-lapse", hook: "This guy messaged me.", length: "about 30 s", source: "common" }] },
};

describe("the plan and script tools", () => {
  it("are all declared, and the six that change the plan (and set_brief) are the only ones that are not read-only", () => {
    for (const name of [...EDITS, ...READS]) expect(tool(name), name).toBeDefined();
    expect(tool("set_brief").readOnly).toBe(false);
    for (const name of EDITS) expect(tool(name).readOnly, name).toBe(false);
    for (const name of READS) expect(tool(name).readOnly, name).toBe(true);
  });

  it("each describes itself well enough to use without other instructions", () => {
    for (const name of [...EDITS, ...READS]) {
      const { description } = tool(name);
      expect(description.length, name).toBeGreaterThan(120);
    }
    // The rule about the person's own lines is in every tool that could break it.
    for (const name of ["plan_set", "plan_edit_line", "plan_remove_line"]) expect(tool(name).description, name).toContain("editedByPerson");
    for (const name of ["plan_set", "plan_edit_line", "plan_remove_line"]) expect(tool(name).description, name).toContain("confirmOverwrite");
    expect(tool("script_offer_choices").description).toContain("offer_angles");
    expect(tool("offer_angles").description).toContain("truly different");
    expect(tool("offer_angles").description).toContain("Write no script lines");
    expect(tool("offer_formats").description).toContain("Never claim research");
    expect(tool("set_brief").description).toContain("Claude's pick");
    expect(tool("ask_tiny_question").description).not.toContain("At most 3 questions");
    expect(tool("script_suggest_line").description).toContain("Tab accepts");
  });

  it("the brief tools take 2 or 3 cards, an honest source, and only known brief lines", () => {
    const angles = tool("offer_angles").inputSchema;
    expect(angles.safeParse(READ_ARGS.offer_angles).success).toBe(true);
    expect(angles.safeParse({ cards: [{ title: "Only one", why: "x" }] }).success).toBe(false);
    expect(angles.safeParse({ cards: [1, 2, 3, 4].map((i) => ({ title: String(i), why: "x" })) }).success).toBe(false);
    const formats = tool("offer_formats").inputSchema;
    expect(formats.safeParse(READ_ARGS.offer_formats).success).toBe(true);
    expect(formats.safeParse({ cards: [{ format: "x", hook: "y", length: "z", source: "a blog I read" }, { format: "x", hook: "y", length: "z", source: "common" }] }).success).toBe(false);
    const brief = tool("set_brief").inputSchema;
    expect(brief.safeParse({ angle: "Call Carl out", claudesPick: ["angle"] }).success).toBe(true);
    expect(brief.safeParse({ claudesPick: ["story"] }).success).toBe(false);
    expect(brief.safeParse({ stage: "shots" }).success).toBe(true);
  });

  it("take the shapes the brief names", () => {
    const set = tool("plan_set").inputSchema;
    expect(set.safeParse({ lines: [{ text: "Hi", role: "hook", layout: "face-close" }, { text: "Bye", role: "end" }] }).success).toBe(true);
    expect(set.safeParse({ lines: [] }).success).toBe(false);
    expect(set.safeParse({ lines: [{ text: "x", layout: "sideways" }] }).success).toBe(false);
    expect(set.safeParse({ lines: [{ id: "l1", text: "x" }], confirmOverwrite: true }).success).toBe(true);
    expect(tool("plan_edit_line").inputSchema.safeParse({ lineId: "l1", text: "x" }).success).toBe(true);
    expect(tool("plan_edit_line").inputSchema.safeParse({ text: "x" }).success).toBe(false);
    expect(tool("plan_insert_line").inputSchema.safeParse({ afterLineId: "l1", text: "x" }).success).toBe(true);
    expect(tool("plan_reorder").inputSchema.safeParse({ lineIds: ["a", "b"] }).success).toBe(true);
    expect(tool("plan_set_layout").inputSchema.safeParse({ lineId: "a", layout: "screen-only", shotNote: "x" }).success).toBe(true);
    const choices = tool("script_offer_choices").inputSchema;
    expect(choices.safeParse({ question: "Which hook?", options: ["A", "B", "C"] }).success).toBe(true);
    expect(choices.safeParse({ question: "Which hook?", options: ["A"] }).success).toBe(false);
    expect(choices.safeParse({ question: "Which hook?", options: ["A", "B", "C", "D", "E"] }).success).toBe(false);
    expect(tool("script_suggest_line").inputSchema.safeParse({ lineId: "a", text: "x" }).success).toBe(true);
    expect(tool("read_past_videos").inputSchema.safeParse({ limit: 5 }).success).toBe(true);
  });

  it("offer the same layouts as the editor's plan (the web test checks the other side)", () => {
    expect([...PLAN_LAYOUTS]).toEqual(["face-close", "face-full", "face-top-screen-bottom", "screen-only", "broll-over-voice", "custom"]);
  });
});

describe("the plan tools and the panel's modes", () => {
  let editor: TestEditor;
  afterEach(async () => { await editor?.close(); });
  const setMode = async (mode: string) => {
    editor.send({ type: "mode", mode });
    await until(() => editor.relay.getMode(), mode);
  };

  it("Ask refuses every plan edit before it reaches the editor, and still reads and shows", async () => {
    editor = await pairedEditor();
    await setMode("ask");
    for (const name of EDITS) expect(await editor.relay.call(name, {}), name).toEqual({ text: MODE_REFUSALS.ask, isError: true });
    expect(editor.calls).toEqual([]);
    for (const name of READS) expect((await mcpCall(editor.http.port, name, READ_ARGS[name] ?? {})).isError, name).toBe(false);
    expect(editor.calls.map((call) => call.tool)).toEqual(READS);
  });

  it("Plan holds plan edits until Apply: refused with the reason, then allowed for the run that applies the plan", async () => {
    editor = await pairedEditor();
    await setMode("plan");
    const refused = await mcpCall(editor.http.port, "plan_set", { lines: [{ text: "x" }] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/^Plan mode: this would change the edit/);
    expect(editor.calls).toEqual([]);
    const key = "cd".repeat(24);
    editor.relay.registerRun(key, { runId: "run-apply-2", apply: true });
    expect((await mcpCall(editor.http.port, "plan_set", { lines: [{ text: "x" }] }, key)).isError).toBe(false);
    expect(editor.calls.map((call) => call.tool)).toEqual(["plan_set"]);
  });
});
