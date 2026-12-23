import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contextTokens, createStreamParser, looksSignedOut } from "./agent-stream";
import { MODE_REFUSALS } from "./protocol";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8").trim().split("\n");

function parseAll(kind: "claude" | "codex", lines: string[]) {
  const parser = createStreamParser(kind);
  return { events: lines.flatMap((line) => parser.line(line)), outcome: parser.outcome() };
}

describe("Claude Code stream-json", () => {
  it("streams the reply as it is written (--include-partial-messages), only the agent's own", () => {
    const parser = createStreamParser("claude");
    const line = (event: unknown, parent: string | null = null) => parser.line(JSON.stringify({ type: "stream_event", event, parent_tool_use_id: parent, session_id: "s" }));
    expect(line({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })).toEqual([{ kind: "say-delta", text: "", fresh: true }]);
    expect(line({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Bread is " } })).toEqual([{ kind: "say-delta", text: "Bread is " }]);
    expect(line({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "old." } }, "toolu_helper")).toEqual([]);
    expect(line({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t", name: "x" } })).toEqual([]);
    expect(line({ type: "message_stop" })).toEqual([]);
  });

  it("reads a real recorded run with no tools: session, the reply, and the result", () => {
    // Recorded with: claude -p "Reply with exactly: hello" --output-format stream-json --verbose --tools "" --strict-mcp-config --no-session-persistence
    const { events, outcome } = parseAll("claude", fixture("claude-stream-hello.jsonl"));
    expect(events.filter((event) => event.kind !== "usage")).toEqual([
      { kind: "session", sessionId: "b4c3dc87-6cb3-4fe4-b8e3-3628c7555a09" },
      { kind: "say", text: "hello" },
      { kind: "session", sessionId: "b4c3dc87-6cb3-4fe4-b8e3-3628c7555a09" },
    ]);
    expect(outcome).toEqual({ ok: true, text: "hello" });
  });

  it("reports context in use from the recorded run's own usage, and the window from its per-model report", () => {
    const lines = fixture("claude-stream-hello.jsonl");
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, any>);
    const assistant = parsed.find((message) => message.type === "assistant")!;
    const result = parsed.find((message) => message.type === "result")!;
    const usage = assistant.message.usage;
    const expected = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    const model = parsed.find((message) => message.type === "system")!.model as string;
    const window = result.modelUsage[model].contextWindow as number;
    const { events } = parseAll("claude", lines);
    const reports = events.filter((event) => event.kind === "usage");
    // While it runs, the window is not known yet; the result names it.
    expect(reports[0]).toEqual({ kind: "usage", used: expected, window: null, model });
    expect(reports.at(-1)).toEqual({ kind: "usage", used: expected, window, model });
  });

  it("counts input, cache-read and cache-creation tokens, not output", () => {
    expect(contextTokens({ input_tokens: 2, cache_creation_input_tokens: 108304, cache_read_input_tokens: 10, output_tokens: 999 })).toBe(108316);
    expect(contextTokens({ output_tokens: 5 })).toBeNull();
    expect(contextTokens(undefined)).toBeNull();
  });

  it("follows the latest request, not a helper's, and says nothing for Codex", () => {
    const parser = createStreamParser("claude");
    parser.line(JSON.stringify({ type: "system", subtype: "init", session_id: "s-12345678", model: "claude-opus-5-5" }));
    const first = parser.line(JSON.stringify({ type: "assistant", message: { content: [], usage: { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } } }));
    expect(first).toEqual([{ kind: "usage", used: 1010, window: null, model: "claude-opus-5-5" }]);
    expect(parser.line(JSON.stringify({ type: "assistant", parent_tool_use_id: "t1", message: { content: [], usage: { input_tokens: 5 } } }))).toEqual([]);
    const later = parser.line(JSON.stringify({ type: "assistant", message: { content: [], usage: { input_tokens: 3, cache_read_input_tokens: 5000, cache_creation_input_tokens: 200 } } }));
    expect(later).toEqual([{ kind: "usage", used: 5203, window: null, model: "claude-opus-5-5" }]);
    const end = parser.line(JSON.stringify({ type: "result", subtype: "success", result: "ok", session_id: "s-12345678", modelUsage: { "claude-opus-5-5": { contextWindow: 200000 } } }));
    expect(end).toContainEqual({ kind: "usage", used: 5203, window: 200000, model: "claude-opus-5-5" });
    const codex = createStreamParser("codex");
    expect(codex.line(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 24763, cached_input_tokens: 24448, output_tokens: 122 } }))).toEqual([]);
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
