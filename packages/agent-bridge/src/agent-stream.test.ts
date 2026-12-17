import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createStreamParser, looksSignedOut } from "./agent-stream";
import { MODE_REFUSALS } from "./protocol";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8").trim().split("\n");

function parseAll(kind: "claude" | "codex", lines: string[]) {
  const parser = createStreamParser(kind);
  return { events: lines.flatMap((line) => parser.line(line)), outcome: parser.outcome() };
}

describe("Claude Code stream-json", () => {
  it("reads a real recorded run with no tools: session, the reply, and the result", () => {
    // Recorded with: claude -p "Reply with exactly: hello" --output-format stream-json --verbose --tools "" --strict-mcp-config --no-session-persistence
    const { events, outcome } = parseAll("claude", fixture("claude-stream-hello.jsonl"));
    expect(events).toEqual([
      { kind: "session", sessionId: "b4c3dc87-6cb3-4fe4-b8e3-3628c7555a09" },
      { kind: "say", text: "hello" },
      { kind: "session", sessionId: "b4c3dc87-6cb3-4fe4-b8e3-3628c7555a09" },
    ]);
    expect(outcome).toEqual({ ok: true, text: "hello" });
  });

  it("reads a real recorded run with one Cobble tool call: the step starts and ends, without the mcp prefix", () => {
    // Recorded with the companion's own flags (cliArgs) and the connector, while Cobble was not running.
    const { events, outcome } = parseAll("claude", fixture("claude-stream-tool-call.jsonl"));
    expect(events[0]).toMatchObject({ kind: "session" });
    expect(events).toContainEqual({ kind: "step", id: "toolu_01GKreQe9sEzJuCkzRRUireb", tool: "read_project", state: "running" });
    expect(events).toContainEqual({ kind: "step-end", id: "toolu_01GKreQe9sEzJuCkzRRUireb", ok: false, text: expect.stringMatching(/^Cobble is not running/) });
    expect(events.filter((event) => event.kind === "say")).toHaveLength(1);
    expect(outcome?.ok).toBe(true);
  });

  it("marks a step the mode refused", () => {
    const parser = createStreamParser("claude");
    const events = parser.line(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: [{ type: "text", text: MODE_REFUSALS.ask }] }] } }));
    expect(events).toEqual([{ kind: "step-end", id: "t1", ok: false, refused: "ask", text: MODE_REFUSALS.ask }]);
    expect(parser.line(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: MODE_REFUSALS.plan }] } }))[0]).toMatchObject({ refused: "plan", ok: false });
  });

  it("ignores lines that are not JSON, and a helper's own steps", () => {
    const parser = createStreamParser("claude");
    expect(parser.line("not json")).toEqual([]);
    expect(parser.line(JSON.stringify({ type: "assistant", parent_tool_use_id: "x", message: { content: [{ type: "tool_use", id: "a", name: "Read" }] } }))).toEqual([]);
  });

  it("knows a signed-out failure", () => {
    const { outcome } = parseAll("claude", [JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" })]);
    expect(outcome).toEqual({ ok: false, text: "Not logged in · Please run /login", signedOut: true });
    expect(looksSignedOut("The editor did not answer in time.")).toBe(false);
  });
});

describe("Codex exec --json", () => {
  it("reads the thread, a tool call, the message and the end", () => {
    const { events, outcome } = parseAll("codex", [
      { type: "thread.started", thread_id: "0199a213-81c0-7800-8aa1-bbab2a035a53" },
      { type: "turn.started" },
      { type: "item.started", item: { id: "item_1", type: "mcp_tool_call", server: "cobble", tool: "read_timeline", status: "in_progress" } },
      { type: "item.completed", item: { id: "item_1", type: "mcp_tool_call", server: "cobble", tool: "read_timeline", status: "completed", result: { content: [{ type: "text", text: "Timeline 12.0 s." }] } } },
      { type: "item.completed", item: { id: "item_2", type: "agent_message", text: "It is 12 seconds long." } },
      { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } },
    ].map((event) => JSON.stringify(event)));
    expect(events).toEqual([
      { kind: "session", sessionId: "0199a213-81c0-7800-8aa1-bbab2a035a53" },
      { kind: "step", id: "item_1", tool: "read_timeline", state: "running" },
      { kind: "step-end", id: "item_1", ok: true, text: "Timeline 12.0 s." },
      { kind: "say", text: "It is 12 seconds long." },
    ]);
    expect(outcome).toEqual({ ok: true, text: "It is 12 seconds long." });
  });

  it("reads a failed turn", () => {
    const { outcome } = parseAll("codex", [JSON.stringify({ type: "turn.failed", error: { message: "You are not logged in. Run codex login." } })]);
    expect(outcome).toEqual({ ok: false, text: "You are not logged in. Run codex login.", signedOut: true });
  });
});
