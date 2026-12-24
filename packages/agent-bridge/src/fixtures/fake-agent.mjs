#!/usr/bin/env node
// A stand-in for `claude` in tests. It answers the same commands the companion
// sends (--version, auth status --json, -p … --output-format stream-json) and
// speaks the same stream-json, but the "model" is a script in the prompt:
//
//   call <tool> <json>   call a Cobble tool through the real connector (from --mcp-config)
//   say <words>          an assistant message
//   sleep <ms>           wait
//   fail <words>         end with an error
//   stream <words>       an assistant message written a word at a time (FAKE_AGENT_STREAM_MS apart, default 120 ms)
//   signedout            end the way a signed-out CLI does
//
// In <json>, $clip0, $clip1 … are clip ids from read_timeline and $textTrack is the text track.
// FAKE_AGENT_LOG=<file> appends each run's argv, prompt and system prompt (from --append-system-prompt-file) as one JSON line.
// FAKE_AGENT_CONFIG_LOG=<file> appends the connector command from --mcp-config.
// FAKE_AGENT_RESULTS_LOG=<file> appends each tool result (its text and how many images) as one JSON line.
// FAKE_AGENT_SIGNED_OUT=1 makes `auth status` say nobody is signed in.
// FAKE_AGENT_PLAYBOOK=<file> is a JSON list of { "match": "<regex>", "commands": ["call …", "say …"] }: the first rule
// whose regex matches the prompt adds its commands, so a test can type plain words. $lineId is the first
// "lineId <id>" named in the prompt (the line the person selected or answered about); $inspId the first insp-… id.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";

const argv = process.argv.slice(2);
const out = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const flag = (name) => {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
};

if (argv[0] === "--version") {
  console.log("9.9.9 (Fake Agent)");
  process.exit(0);
}
if (argv[0] === "auth" && argv[1] === "status") {
  const signedIn = process.env.FAKE_AGENT_SIGNED_OUT !== "1";
  console.log(JSON.stringify({ loggedIn: signedIn }));
  process.exit(signedIn ? 0 : 1);
}
if (!argv.includes("-p")) {
  console.error("fake agent: expected -p");
  process.exit(2);
}

let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
const blindFile = flag("--system-prompt-file");
if (blindFile) {
  // A blind run (prompt 25): one stream-json message with text and pictures, no tools, no connector. The answer is the
  // first playbook rule whose regex matches the text: its "say" lines. FAKE_AGENT_LOG gets everything the run was given.
  const content = JSON.parse(prompt.trim().split("\n")[0]).message.content;
  const text = content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
  const system = readFileSync(blindFile, "utf8");
  if (process.env.FAKE_AGENT_LOG) appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify({ argv, prompt: text, system, images: content.filter((part) => part.type === "image").length, blind: true, cwd: process.cwd(), files: readdirSync(process.cwd()) })}\n`);
  const rules = process.env.FAKE_AGENT_PLAYBOOK ? JSON.parse(readFileSync(process.env.FAKE_AGENT_PLAYBOOK, "utf8")) : [];
  const rule = rules.find((entry) => entry.blind && new RegExp(entry.match, "m").test(text));
  if (process.env.FAKE_AGENT_BLIND_MS) await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_AGENT_BLIND_MS)));
  const said = rule?.commands.filter((line) => line.startsWith("say ")).map((line) => line.slice(4)).join("\n")
    ?? (system.includes('"same"') ? '{"same": true}' : JSON.stringify({ about: "Someone explains one thing.", opening: { keep: true, why: "It starts at once." }, scroll: [], unclear: [], payoff: { paid: true, at: 1, why: "It ends on its point." } }));
  const id = randomUUID();
  out({ type: "system", subtype: "init", cwd: process.cwd(), session_id: id, tools: [], mcp_servers: [], model: "fake" });
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: said }] }, parent_tool_use_id: null, session_id: id });
  out({ type: "result", subtype: "success", is_error: false, result: said, session_id: id, num_turns: 1, duration_ms: 1 });
  process.exit(0);
}
const systemFile = flag("--append-system-prompt-file");
const system = systemFile ? readFileSync(systemFile, "utf8") : flag("--append-system-prompt");
if (process.env.FAKE_AGENT_LOG) appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify({ argv, prompt, system })}\n`);

// --fork-session: carry on from --resume in a new session, as the real CLI does.
const sessionId = argv.includes("--fork-session") ? randomUUID() : flag("--resume") ?? randomUUID();
const partial = argv.includes("--include-partial-messages");
const config = JSON.parse(readFileSync(flag("--mcp-config"), "utf8")).mcpServers.cobble;
if (process.env.FAKE_AGENT_CONFIG_LOG) appendFileSync(process.env.FAKE_AGENT_CONFIG_LOG, `${JSON.stringify({ command: config.command, args: config.args })}\n`);

/** A minimal MCP client over stdio, the way the real CLI talks to the connector. */
function mcpClient() {
  const child = spawn(config.command, config.args, { env: { ...process.env, ...config.env }, stdio: ["pipe", "pipe", "inherit"] });
  let buffer = "";
  let id = 0;
  const waiting = new Map();
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      if (message.id !== undefined && waiting.has(message.id)) {
        waiting.get(message.id)(message);
        waiting.delete(message.id);
      }
    }
  });
  const request = (method, params) => new Promise((resolve) => {
    id += 1;
    waiting.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  return {
    async start() {
      await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "9.9.9" } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    },
    async call(name, args) {
      const reply = await request("tools/call", { name, arguments: args });
      const text = (reply.result?.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n") || reply.error?.message || "";
      const images = (reply.result?.content ?? []).filter((part) => part.type === "image");
      return { text, images, isError: reply.result?.isError === true || Boolean(reply.error) };
    },
    close() { child.stdin.end(); child.kill(); },
  };
}

out({ type: "system", subtype: "init", cwd: process.cwd(), session_id: sessionId, tools: [], mcp_servers: [{ name: "cobble", status: "connected" }], model: "fake", permissionMode: flag("--permission-mode") ?? "default" });

const playbook = process.env.FAKE_AGENT_PLAYBOOK ? JSON.parse(readFileSync(process.env.FAKE_AGENT_PLAYBOOK, "utf8")) : [];
const rule = playbook.find((entry) => !entry.blind && new RegExp(entry.match, "m").test(prompt));
// A line id has a hyphen or a digit ("line-ab12cd"), so words such as "lineId and gapId" in the screen's context never
// count; one named in the person's own request (after "Now:") wins over one in the context.
const ownPart = prompt.includes("\n---\n\nNow:\n") ? prompt.slice(prompt.lastIndexOf("\n---\n\nNow:\n")) : "";
const LINE_ID = /lineId ([A-Za-z0-9_]*[-\d][A-Za-z0-9_-]*)/;
const namedLine = LINE_ID.exec(ownPart)?.[1] ?? LINE_ID.exec(prompt)?.[1] ?? /lineId ([A-Za-z0-9_-]+)/.exec(prompt)?.[1] ?? "";
// $inspId is the first inspiration item id named in the prompt (a reel the person picked to study).
const namedInspiration = /\b(insp-[a-z0-9]+-[a-z0-9]+)\b/.exec(ownPart || prompt)?.[1] ?? "";
// $inspId2: the second, for a prompt that picks two reels.
const namedInspiration2 = [...new Set([...(ownPart || prompt).matchAll(/\b(insp-[a-z0-9]+-[a-z0-9]+)\b/g)].map((m) => m[1]))][1] ?? "";
const commands = [...(rule?.commands ?? []), ...prompt.split("\n").map((line) => line.trim().replace(/^\d+\.\s*/, "")).filter((line) => /^(call|say|stream|sleep|fail|signedout)\b/.test(line))];
let client = null;
// $canvasId: the last view id a tool named in its reply ("(cv-…)"), so a test can look at the view it just made.
// $memId: the last memory line id ("m-…") a tool named. $reel0, $reel1 …: the reel codes in a buddy run's prompt, and
// $reelId0 …: their inspiration ids. $question0 …: the ids of viewers' questions in it.
// $madeId: the last made clip (or preview of one) a tool named.
const names = { clips: [], textTrack: "", canvas: "", memory: "", made: "" };
const buddyReels = [...prompt.matchAll(/^- code (\S+), /gm)].map((match) => match[1]);
const buddyReelIds = [...prompt.matchAll(/study_reel id (insp-\S+?)[: ]/g)].map((match) => match[1]);
const buddyQuestions = [...prompt.matchAll(/(\d{5,}) “/g)].map((match) => match[1]);
let n = 0;
let lastSaid = "";
// Usage like the real CLI's: "context N" in the prompt sets the tokens in context; otherwise 1,000 per 4,000 characters
// plus 20,000 of instructions. The result names a 200,000-token window for the fake model.
const contextLine = /^context (\d+)$/m.exec(prompt);
const inContext = contextLine ? Number(contextLine[1]) : 20_000 + Math.ceil(prompt.length / 4);
const usage = () => ({ input_tokens: 3, cache_read_input_tokens: inContext - 503, cache_creation_input_tokens: 500, output_tokens: 1 });
const assistant = (content) => out({ type: "assistant", message: { role: "assistant", content, usage: usage() }, parent_tool_use_id: null, session_id: sessionId });

async function call(tool, args) {
  client ??= mcpClient();
  if (n === 0) await client.start();
  const toolId = `toolu_fake_${(n += 1)}`;
  assistant([{ type: "tool_use", id: toolId, name: `mcp__cobble__${tool}`, input: args }]);
  const result = await client.call(tool, args);
  if (process.env.FAKE_AGENT_RESULTS_LOG) appendFileSync(process.env.FAKE_AGENT_RESULTS_LOG, `${JSON.stringify({ tool, text: result.text, isError: Boolean(result.isError), images: result.images?.length ?? 0 })}\n`);
  out({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolId, content: result.text, is_error: result.isError }] }, parent_tool_use_id: null, session_id: sessionId });
  return result;
}

let failure = "";
for (const line of commands) {
  const [word, ...rest] = line.split(" ");
  const tail = rest.join(" ");
  if (word === "say" || word === "stream") {
    if (partial) {
      // Like the real CLI with --include-partial-messages: the text block's start, its words, then the whole message.
      out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, parent_tool_use_id: null, session_id: sessionId });
      const parts = word === "stream" ? tail.split(/(?<= )/) : [tail];
      for (const part of parts) {
        out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: part } }, parent_tool_use_id: null, session_id: sessionId });
        if (word === "stream") await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_AGENT_STREAM_MS ?? 120)));
      }
    }
    assistant([{ type: "text", text: tail }]);
    lastSaid = tail;
  }
  if (word === "sleep") await new Promise((resolve) => setTimeout(resolve, Number(tail)));
  if (word === "fail") { failure = tail || "It failed."; break; }
  if (word === "signedout") {
    out({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login", session_id: sessionId });
    process.exit(1);
  }
  if (word === "call") {
    const [tool, ...json] = rest;
    let raw = json.join(" ") || "{}";
    if (/\$(clip\d|textTrack)/.test(raw) && !names.clips.length) {
      const timeline = await call("read_timeline", {});
      names.clips = [...timeline.text.matchAll(/Clip (\S+) media/g)].map((match) => match[1]);
      names.textTrack = /Track (\S+) “[^”]*” \(text/.exec(timeline.text)?.[1] ?? "";
    }
    raw = raw.replace(/\$clip(\d)/g, (_, index) => names.clips[Number(index)] ?? "").replace(/\$textTrack/g, names.textTrack).replace(/\$lineId/g, namedLine).replace(/\$inspId2/g, namedInspiration2).replace(/\$inspId/g, namedInspiration).replace(/\$canvasId/g, names.canvas)
      .replace(/\$madeId/g, names.made).replace(/\$memId/g, names.memory).replace(/\$reelId(\d)/g, (_, index) => buddyReelIds[Number(index)] ?? "").replace(/\$reel(\d)/g, (_, index) => buddyReels[Number(index)] ?? "").replace(/\$question(\d)/g, (_, index) => buddyQuestions[Number(index)] ?? "");
    const result = await call(tool, JSON.parse(raw));
    names.canvas = /\b(cv-[a-z0-9]+-[a-z0-9]+)\b/.exec(result.text)?.[1] ?? names.canvas;
    names.made = /\b(made-[a-z0-9]+-\d+)\b/.exec(result.text)?.[1] ?? names.made;
    names.memory = /\b(m-[a-z0-9]+-[a-z0-9]+)\b/.exec(result.text)?.[1] ?? names.memory;
  }
}
client?.close();
// FAKE_AGENT_RESULT_LAST_SAY=1: the result is the last thing said, as with the real CLI (whose result is its final
// text); otherwise "Finished.".
const said = failure || (process.env.FAKE_AGENT_RESULT_LAST_SAY === "1" && lastSaid) || "Finished.";
if (!failure) assistant([{ type: "text", text: said }]);
out({ type: "result", subtype: failure ? "error_during_execution" : "success", is_error: Boolean(failure), result: said, session_id: sessionId, num_turns: n + 1, duration_ms: 1, usage: usage(), modelUsage: { fake: { contextWindow: 200_000 } } });
process.exit(failure ? 1 : 0);
