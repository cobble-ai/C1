import { afterEach, describe, expect, it } from "vitest";
import { MODE_REFUSALS } from "./protocol";
import { mcpCall, pairedEditor, until, type TestEditor } from "./test-editor";
import { bridgeTools } from "./tools";
import { PLAN_LAYOUTS } from "./tools-plan";

const tool = (name: string) => bridgeTools.find((item) => item.name === name)!;
const EDITS = ["plan_set", "plan_edit_line", "plan_insert_line", "plan_remove_line", "plan_reorder", "plan_set_layout"];
const READS = ["plan_read", "script_offer_choices", "script_suggest_line", "script_check", "read_past_videos"];
const READ_ARGS: Record<string, Record<string, unknown>> = {
  script_offer_choices: { question: "Which hook?", options: ["A", "B"] },
  script_suggest_line: { lineId: "l1", text: "x" },
};

describe("the plan and script tools", () => {
  it("are all declared, and the six that change the plan are the only ones that are not read-only", () => {
    for (const name of [...EDITS, ...READS]) expect(tool(name), name).toBeDefined();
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
    expect(tool("script_offer_choices").description).toContain("At most 3 questions");
    expect(tool("script_suggest_line").description).toContain("Tab accepts");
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
