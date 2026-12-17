import { afterEach, describe, expect, it } from "vitest";
import { MODE_REFUSALS } from "./protocol";
import { mcpCall, pairedEditor, until, type TestEditor } from "./test-editor";
import { bridgeTools } from "./tools";

/** The mode is enforced where tool calls are dispatched, for every agent, not only in its instructions. */
describe("modes in the relay", () => {
  let editor: TestEditor;
  afterEach(async () => { await editor?.close(); });

  const setMode = async (mode: string) => {
    editor.send({ type: "mode", mode });
    await until(() => editor.relay.getMode(), mode);
  };

  it("is Agent by default, so a terminal agent edits as before", async () => {
    editor = await pairedEditor();
    expect(editor.relay.getMode()).toBe("agent");
    expect(await mcpCall(editor.http.port, "edit_cut", { ranges: [{ start: 1, end: 2 }] })).toEqual({ text: "Done.", isError: false });
    expect(editor.calls.map((call) => call.tool)).toEqual(["edit_cut"]);
  });

  it("Ask refuses every tool that would change the edit, with the plain reason, and never reaches the editor", async () => {
    editor = await pairedEditor();
    await setMode("ask");
    const edits = bridgeTools.filter((tool) => !tool.readOnly).map((tool) => tool.name);
    expect(edits).toEqual(expect.arrayContaining(["edit_cut", "undo", "create_variations", "export_versions"]));
    // Every edit tool, where calls are dispatched; and one through MCP, as an agent makes it.
    for (const tool of edits) expect(await editor.relay.call(tool, {}), tool).toEqual({ text: MODE_REFUSALS.ask, isError: true });
    expect(await mcpCall(editor.http.port, "edit_cut", { ranges: [{ start: 1, end: 2 }] })).toEqual({ text: MODE_REFUSALS.ask, isError: true });
    expect(MODE_REFUSALS.ask).toBe("Ask mode: this would change the edit, so it was not done. Switch to Agent or Plan.");
    expect(editor.calls).toEqual([]);
    // Reading still works.
    expect((await mcpCall(editor.http.port, "read_timeline")).text).toBe("Done.");
    expect(editor.calls.map((call) => call.tool)).toEqual(["read_timeline"]);
  });

  it("Plan refuses edits and accepts propose_plan, which goes to the editor and not to the project", async () => {
    editor = await pairedEditor();
    await setMode("plan");
    const refused = await mcpCall(editor.http.port, "edit_trim", { clipId: "c1", inPoint: 1 });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/^Plan mode: this would change the edit, so it was not done\./);
    const plan = await mcpCall(editor.http.port, "propose_plan", { summary: "Tighten the opening", steps: ["Cut the first pause.", "Add captions."] });
    expect(plan.isError).toBe(false);
    expect(plan.text).toMatch(/^Done\. The plan \(2 steps\) is shown to the person/);
    const shown = await editor.waitFor((message) => message.type === "plan");
    expect(shown).toMatchObject({ type: "plan", runId: "", summary: "Tighten the opening", steps: ["Cut the first pause.", "Add captions."] });
    expect(editor.calls).toEqual([]);
    expect((await mcpCall(editor.http.port, "propose_plan", { summary: "x", steps: [] })).isError).toBe(true);
  });

  it("a plan being applied may edit in Plan mode, as one request, and is kept to its version", async () => {
    editor = await pairedEditor();
    await setMode("plan");
    const key = "ab".repeat(24);
    editor.relay.registerRun(key, { runId: "run-apply-1", apply: true, versionId: "v-plan" });
    expect((await mcpCall(editor.http.port, "edit_cut", { ranges: [{ start: 1, end: 2 }] }, key)).text).toBe("Done.");
    expect((await mcpCall(editor.http.port, "edit_pace", { factor: 1.1 }, key)).text).toBe("Done.");
    expect(editor.calls).toEqual([
      { tool: "edit_cut", args: { ranges: [{ start: 1, end: 2 }], versionId: "v-plan" }, turn: "run-apply-1" },
      { tool: "edit_pace", args: { factor: 1.1, versionId: "v-plan" }, turn: "run-apply-1" },
    ]);
    const outside = await mcpCall(editor.http.port, "switch_version", { versionId: "main" }, key);
    expect(outside).toEqual({ text: "Not done. This plan is being applied in its own version, so work only inside it.", isError: true });
    // Anyone else is still in Plan mode.
    expect((await mcpCall(editor.http.port, "edit_cut", { ranges: [{ start: 1, end: 2 }] }, "someone-else")).isError).toBe(true);
    editor.relay.unregisterRun(key);
    expect((await mcpCall(editor.http.port, "edit_cut", { ranges: [{ start: 1, end: 2 }] }, key)).isError).toBe(true);
  });

  it("ignores a mode it does not know, and goes back to Agent when the editor leaves", async () => {
    editor = await pairedEditor();
    await setMode("ask");
    editor.send({ type: "mode", mode: "root" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(editor.relay.getMode()).toBe("ask");
    editor.ws.close();
    await until(() => editor.relay.getMode(), "agent");
  });
});
