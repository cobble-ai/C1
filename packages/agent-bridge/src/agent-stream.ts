import type { AgentCliKind, AgentMode, RunEvent } from "./protocol";
import { MODE_REFUSALS } from "./protocol";

/**
 * Turns one line of the agent's own output into what the panel shows.
 * Claude Code: `claude -p --output-format stream-json --verbose` (one JSON object per line).
 * Codex: `codex exec --json` (one JSON event per line).
 * Lines that are not JSON, or not about the run, give nothing.
 */

/** How the run ended, as the agent itself reported it. Sent when the process exits. */
export interface RunOutcome {
  ok: boolean;
  text: string;
  signedOut?: boolean;
}

export interface StreamParser {
  line(raw: string): RunEvent[];
  /** The agent's own final word, once it has given one. */
  outcome(): RunOutcome | null;
}

const COBBLE_PREFIX = /^mcp__cobble__/;
/** What a CLI says when nobody is signed in. Checked only on a failed run. */
const SIGNED_OUT = /not logged in|please run \/login|\/login|log ?in again|invalid api key|authentication_error|oauth token (has )?expired|no credentials|not authenticated|codex login/i;

export function looksSignedOut(text: string): boolean {
  return SIGNED_OUT.test(text);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstLine(text: string, max = 240): string {
  return (text.split("\n").find((part) => part.trim()) ?? "").trim().slice(0, max);
}

function refusalOf(text: string): AgentMode | undefined {
  if (text.startsWith(MODE_REFUSALS.ask.split(":")[0] + ":")) return "ask";
  if (text.startsWith(MODE_REFUSALS.plan.split(":")[0] + ":")) return "plan";
  return undefined;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : "")).filter(Boolean).join("\n");
  return "";
}

function stepEnd(id: string, ok: boolean, text: string): RunEvent {
  const refused = refusalOf(text);
  return { kind: "step-end", id, ok: ok && !refused, ...(refused ? { refused } : {}), ...(text ? { text: firstLine(text) } : {}) };
}

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** input + cache read + cache creation: what Claude Code counts as context in use (its status line's total_input_tokens). */
export function contextTokens(usage: unknown): number | null {
  if (!isRecord(usage)) return null;
  if (typeof usage.input_tokens !== "number") return null;
  return count(usage.input_tokens) + count(usage.cache_read_input_tokens) + count(usage.cache_creation_input_tokens);
}

function claudeParser(most: number): StreamParser {
  let outcome: RunOutcome | null = null;
  let model: string | undefined;
  let used: number | null = null;
  let window: number | null = null;
  return {
    outcome: () => outcome,
    line(raw) {
      let message: unknown;
      try {
        message = JSON.parse(raw);
      } catch {
        return [];
      }
      if (!isRecord(message)) return [];
      const events: RunEvent[] = [];
      if (message.type === "system" && message.subtype === "init" && typeof message.session_id === "string") {
        events.push({ kind: "session", sessionId: message.session_id });
        if (typeof message.model === "string") model = message.model;
      }
      // Each request of the main conversation reports its usage; the latest one is what the context holds now.
      // --include-partial-messages: the reply as it is written. Only the agent's own text, never a subagent's.
      if (message.type === "stream_event" && !message.parent_tool_use_id && isRecord(message.event)) {
        const event = message.event;
        if (event.type === "content_block_start" && isRecord(event.content_block) && event.content_block.type === "text") events.push({ kind: "say-delta", text: "", fresh: true });
        if (event.type === "content_block_delta" && isRecord(event.delta) && event.delta.type === "text_delta" && typeof event.delta.text === "string" && event.delta.text) {
          events.push({ kind: "say-delta", text: event.delta.text.slice(0, 4000) });
        }
        return events;
      }
      if (message.type === "assistant" && !message.parent_tool_use_id && isRecord(message.message)) {
        const tokens = contextTokens(message.message.usage);
        if (tokens !== null && tokens !== used) {
          used = tokens;
          events.push({ kind: "usage", used, window, ...(model ? { model } : {}) });
        }
      }
      // Steps of the main conversation only; a helper's own steps are not the person's request.
      const inner = isRecord(message.message) ? message.message.content : undefined;
      if (message.type === "assistant" && Array.isArray(inner) && !message.parent_tool_use_id) {
        for (const block of inner) {
          if (!isRecord(block)) continue;
          if (block.type === "text" && typeof block.text === "string" && block.text.trim()) events.push({ kind: "say", text: block.text.trim().slice(0, 4000) });
          if (block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string") {
            events.push({ kind: "step", id: block.id, tool: block.name.replace(COBBLE_PREFIX, ""), state: "running" });
          }
        }
      }
      if (message.type === "user" && Array.isArray(inner)) {
        for (const block of inner) {
          if (!isRecord(block) || block.type !== "tool_result" || typeof block.tool_use_id !== "string") continue;
          const words = textOf(block.content);
          if (words.startsWith("Web search results for query")) events.push({ kind: "web", urls: [...new Set(words.match(/https?:\/\/[^\s"'<>)\\\]]+/g) ?? [])].slice(0, 60) });
          events.push(stepEnd(block.tool_use_id, block.is_error !== true, words));
        }
      }
      if (message.type === "result") {
        const errors = Array.isArray(message.errors) ? message.errors.filter((item): item is string => typeof item === "string").join(" ") : "";
        const text = typeof message.result === "string" && message.result ? message.result : errors;
        const ok = message.is_error !== true && message.subtype === "success";
        outcome = { ok, text: text.slice(0, most), ...(!ok && looksSignedOut(text) ? { signedOut: true } : {}) };
        if (typeof message.session_id === "string") events.push({ kind: "session", sessionId: message.session_id });
        // The window of the model in use, from the CLI's own per-model report.
        const models = isRecord(message.modelUsage) ? message.modelUsage : {};
        const mine = (model && isRecord(models[model]) ? models[model] : Object.values(models).find(isRecord)) as Record<string, unknown> | undefined;
        if (mine && count(mine.contextWindow)) window = count(mine.contextWindow);
        if (used !== null) events.push({ kind: "usage", used, window, ...(model ? { model } : {}) });
      }
      return events;
    },
  };
}

function codexParser(): StreamParser {
  let outcome: RunOutcome | null = null;
  let said = "";
  return {
    outcome: () => outcome,
    line(raw) {
      let message: unknown;
      try {
        message = JSON.parse(raw);
      } catch {
        return [];
      }
      if (!isRecord(message)) return [];
      const events: RunEvent[] = [];
      const item = isRecord(message.item) ? message.item : null;
      if (message.type === "thread.started" && typeof message.thread_id === "string") events.push({ kind: "session", sessionId: message.thread_id });
      if (item && item.type === "mcp_tool_call" && typeof item.id === "string") {
        if (message.type === "item.started") events.push({ kind: "step", id: item.id, tool: typeof item.tool === "string" ? item.tool : "", state: "running" });
        if (message.type === "item.completed") {
          const error = isRecord(item.error) && typeof item.error.message === "string" ? item.error.message : "";
          const result = isRecord(item.result) ? textOf(item.result.content) : "";
          events.push(stepEnd(item.id, item.status !== "failed" && !error, error || result));
        }
      }
      if (item && item.type === "agent_message" && message.type === "item.completed" && typeof item.text === "string" && item.text.trim()) {
        said = item.text.trim();
        events.push({ kind: "say", text: said.slice(0, 4000) });
      }
      // Codex's turn.completed usage adds up every request in the turn and names no context window, so it says
      // nothing reliable about how full the context is: no usage event, and the panel shows "unknown".
      if (message.type === "turn.completed") outcome = { ok: true, text: said };
      if (message.type === "turn.failed" || message.type === "error") {
        const error = isRecord(message.error) && typeof message.error.message === "string" ? message.error.message : typeof message.message === "string" ? message.message : "The agent stopped with an error.";
        outcome = { ok: false, text: error.slice(0, 4000), ...(looksSignedOut(error) ? { signedOut: true } : {}) };
      }
      return events;
    },
  };
}

/** `most`: the longest answer kept, in characters. A blind run's answer is a list, longer than anything said in the chat. */
export function createStreamParser(kind: AgentCliKind, most = 4000): StreamParser {
  return kind === "codex" ? codexParser() : claudeParser(most);
}
