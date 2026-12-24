import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentRuns, cliArgs, detectCli, MAX_PROMPT } from "./agent-runs";
import { AGENT_MODELS, isAgentModel } from "./protocol";
import { writeSession } from "./session-file";
import { pairedEditor, TEST_TOKEN, until, type TestEditor } from "./test-editor";

const FAKE = fileURLToPath(new URL("./fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../bin/cobble-mcp.mjs", import.meta.url));

/** The run lifecycle with a fake CLI that speaks Claude Code's stream-json and calls tools through the real connector. */
describe("agent runs", () => {
  let editor: TestEditor;
  let dir: string;
  let log: string;
  let runs: AgentRuns;

  let restarts = 0;
  const setup = async (env: Record<string, string> = {}) => {
    restarts = 0;
    editor = await pairedEditor((tool) => (tool === "read_timeline" ? "Timeline 4.0 s.\nTrack t1 “Main” (video).\n  Clip clip-a media m1 “a” at 0.00 s" : "Done."));
    const sessionFile = join(dir, "session.json");
    writeSession(sessionFile, { token: TEST_TOKEN, bridgePort: editor.http.port, editorUrl: "http://localhost:1/", pid: process.pid });
    runs = new AgentRuns({
      relay: editor.relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "work"), playbook: "PLAYBOOK TEXT", onRestart: () => { restarts += 1; },
      env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_LOG: log, ...env },
    });
  };
  const events = (runId: string) => editor.received.filter((message) => message.type === "run" && message.runId === runId).map((message) => message.event as Record<string, unknown>);
  const ended = (runId: string, ms = 30_000) => editor.waitFor((message) => message.type === "run" && message.runId === runId && (message.event as { kind: string }).kind === "end", ms).then((message) => message.event as Record<string, unknown>);
  const logged = () => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { argv: string[]; prompt: string; system: string });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cobble-runs-test-"));
    log = join(dir, "agent.log");
  });
  afterEach(async () => {
    runs?.stopAll();
    await editor?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("finds the CLI and whether it is signed in, only from the CLI itself", async () => {
    expect((await detectCli({ ...process.env, COBBLE_AGENT_CLI: FAKE })).status).toEqual({ type: "agent-cli", state: "ready", kind: "claude", name: "Claude Code", version: "9.9.9 (Fake Agent)" });
    expect((await detectCli({ ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_SIGNED_OUT: "1" })).status.state).toBe("signed-out");
    expect((await detectCli({ ...process.env, COBBLE_AGENT_CLI: join(dir, "no-such-agent") })).status).toEqual({ type: "agent-cli", state: "missing" });
  });

  it("restarts when the editor asks (prompt 24), streams the reply word by word, and forks a resumed session", async () => {
    await setup();
    editor.send({ type: "bridge-restart" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(restarts).toBe(1);
    editor.send({ type: "run-start", runId: "run-stream-1", prompt: "stream Three angles are in the chat.", mode: "agent", resume: "session-abcdef12", fork: true });
    expect((await ended("run-stream-1")).ok).toBe(true);
    const deltas = events("run-stream-1").filter((event) => event.kind === "say-delta").map((event) => event.text).join("");
    expect(deltas).toBe("Three angles are in the chat.");
    const sessions = events("run-stream-1").filter((event) => event.kind === "session").map((event) => event.sessionId);
    // A fork is a new session: the one it came from stays as it was.
    expect(sessions.every((id) => id !== "session-abcdef12")).toBe(true);
    const [{ argv, system }] = logged();
    expect(argv.join(" ")).toContain("--resume session-abcdef12 --fork-session");
    // A refused tool: the agent has words it can repeat, and is never to ask the person to allow anything.
    expect(system).toContain("Press Restart in the chat");
    expect(system).toMatch(/Never ask the person to allow, grant or approve anything/);
  });

  it("a buddy run gets only its few tools and web search, and gives way to the person (prompt 26)", async () => {
    await setup();
    editor.send({ type: "buddy-start", runId: "buddy-run-0001", web: true, prompt: `call plan_set {"lines":[]}\ncall memory_read {}\nsay Left 2 ideas.` });
    const done = await ended("buddy-run-0001");
    expect(done).toMatchObject({ ok: true });
    // Refused at the bridge, whatever the run tries; the ones it has go through.
    expect(events("buddy-run-0001").filter((event) => event.kind === "step-end").map((event) => event.ok)).toEqual([false, true]);
    const [{ argv, system }] = logged();
    expect(argv[argv.indexOf("--tools") + 1]).toBe("WebSearch");
    const allowed = argv.find((arg) => arg.startsWith("--allowedTools="))!;
    expect(allowed).toBe("--allowedTools=mcp__cobble__memory_read,mcp__cobble__ideas,mcp__cobble__study_reel,mcp__cobble__read_past_videos,mcp__cobble__read_profile,WebSearch");
    expect(system).toContain("Never present a guess about them as a fact");
    // A chat run has no web search, and a request from the person stops the buddy.
    editor.send({ type: "buddy-start", runId: "buddy-run-0002", prompt: "sleep 20000\nsay Late." });
    await editor.waitFor((message) => message.type === "run" && message.runId === "buddy-run-0002" && (message.event as { kind: string }).kind === "started");
    expect(runs.busy()).toBeNull();
    editor.send({ type: "run-start", runId: "run-person-01", prompt: "say Here.", mode: "agent" });
    expect(await ended("buddy-run-0002")).toMatchObject({ ok: false, stopped: true });
    expect((await ended("run-person-01")).ok).toBe(true);
    const chat = logged().at(-1)!;
    expect(chat.argv[chat.argv.indexOf("--tools") + 1]).toBe("");
    expect(chat.argv.join(" ")).not.toContain("WebSearch");
  });

  it("the first watch is blind: no tools, no connector, no playbook, an empty folder, and it runs beside a chat run (prompt 25)", async () => {
    await setup({ FAKE_AGENT_BLIND_MS: "300" });
    // A secret in the bridge's own working folder and in the chat run beside it: neither may reach the watcher.
    editor.send({ type: "run-start", runId: "run-chat-0001", prompt: "The secret word is PINEAPPLE\nsleep 900\nsay Done.", mode: "agent" });
    await editor.waitFor((message) => message.type === "run" && message.runId === "run-chat-0001");
    const image = { mimeType: "image/jpeg", data: "/9j/4AAQ" };
    editor.send({ type: "blind-start", runId: "blind-run-0001", task: "first-watch", text: "The video is 9 seconds long.", images: [image, image, { mimeType: "text/html", data: "x" }] });
    editor.send({ type: "blind-start", runId: "blind-run-0002", task: "first-watch", text: "Another.", images: [] });
    // One at a time.
    expect((await ended("blind-run-0002")).text).toMatch(/already watching/);
    const done = await ended("blind-run-0001");
    expect(done.ok).toBe(true);
    expect(JSON.parse(done.text as string).about).toBe("Someone explains one thing.");
    expect((await ended("run-chat-0001")).ok).toBe(true);
    const blind = logged().find((entry) => (entry as { blind?: boolean }).blind) as unknown as { argv: string[]; prompt: string; system: string; images: number; files: string[]; cwd: string };
    expect(blind.images).toBe(2);
    expect(blind.argv[blind.argv.indexOf("--tools") + 1]).toBe("");
    expect(blind.argv).toEqual(expect.arrayContaining(["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]));
    expect(blind.argv[blind.argv.indexOf("--setting-sources") + 1]).toBe("");
    for (const flag of ["--mcp-config", "--resume", "--append-system-prompt-file", "--allowedTools"]) expect(blind.argv).not.toContain(flag);
    expect(blind.files).toEqual([]);
    const given = JSON.stringify(blind);
    for (const word of ["PINEAPPLE", "PLAYBOOK TEXT", "Cobble", "script", "brief"]) expect(given.toLowerCase()).not.toContain(word.toLowerCase());
    expect(existsSync(blind.cwd)).toBe(false);
  });

  it("tells the editor when no agent is installed, and starts nothing", async () => {
    await setup({ COBBLE_AGENT_CLI: join(dir, "no-such-agent") });
    editor.send({ type: "cli-check" });
    expect(await editor.waitFor((message) => message.type === "agent-cli" && message.state !== "checking")).toEqual({ type: "agent-cli", state: "missing" });
    editor.send({ type: "run-start", runId: "run-missing-1", prompt: "Cut the pauses", mode: "agent" });
    expect(await ended("run-missing-1")).toEqual({ kind: "end", ok: false, exitCode: null, text: "No agent is installed." });
    expect(existsSync(log)).toBe(false);
  });

  it("starts a run with the bridge's tools only, streams its steps, and ends", async () => {
    await setup();
    editor.send({ type: "run-start", runId: "run-start-1", prompt: "say Looking first\ncall read_timeline {}\ncall edit_split {\"clipId\":\"$clip0\",\"time\":1}", mode: "agent" });
    const end = await ended("run-start-1");
    expect(end).toEqual({ kind: "end", ok: true, exitCode: 0, text: "Finished." });
    const kinds = events("run-start-1").map((event) => event.kind);
    expect(kinds[0]).toBe("started");
    expect(kinds).toContain("session");
    expect(events("run-start-1").filter((event) => event.kind === "step").map((event) => event.tool)).toEqual(["read_timeline", "read_timeline", "edit_split"]);
    expect(events("run-start-1").filter((event) => event.kind === "step-end").every((event) => event.ok === true)).toBe(true);
    // The calls reached the editor through the real connector, as one request.
    expect(editor.calls.map((call) => call.tool)).toEqual(["read_timeline", "read_timeline", "edit_split"]);
    expect(new Set(editor.calls.map((call) => call.turn))).toEqual(new Set(["run-start-1"]));
    expect(editor.calls[2].args).toEqual({ clipId: "clip-a", time: 1 });
    const [{ argv, prompt }] = logged();
    expect(argv).toEqual(expect.arrayContaining(["-p", "--output-format", "stream-json", "--verbose", "--strict-mcp-config", "--permission-mode", "dontAsk"]));
    expect(argv[argv.indexOf("--tools") + 1]).toBe("");
    expect(argv.find((arg) => arg.startsWith("--allowedTools="))).toMatch(/^--allowedTools=mcp__cobble__read_project,.*mcp__cobble__propose_plan/);
    // The instructions come from a file in the run's folder, never as a long argument.
    expect(argv).not.toContain("--append-system-prompt");
    expect(argv[argv.indexOf("--append-system-prompt-file") + 1]).toMatch(/system-prompt\.md$/);
    expect(logged()[0].system).toMatch(/Mode: Agent\.[\s\S]*PLAYBOOK TEXT/);
    expect(existsSync(argv[argv.indexOf("--append-system-prompt-file") + 1])).toBe(false);
    expect(argv).not.toContain("--resume");
    expect(prompt).toMatch(/^\(Mode: Agent\./);
    // The run's MCP config is gone once it ends.
    const config = argv[argv.indexOf("--mcp-config") + 1];
    expect(existsSync(config)).toBe(false);
  });

  it("starts the connector with its own arguments (the one-file bridge passes connector)", async () => {
    const configLog = join(dir, "config.log");
    editor = await pairedEditor(() => "Done.");
    const sessionFile = join(dir, "session.json");
    writeSession(sessionFile, { token: TEST_TOKEN, bridgePort: editor.http.port, editorUrl: "http://localhost:1/", pid: process.pid });
    runs = new AgentRuns({ relay: editor.relay, sessionFile, connector: CONNECTOR, connectorArgs: ["connector"], workDir: join(dir, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_LOG: log, FAKE_AGENT_CONFIG_LOG: configLog } });
    editor.send({ type: "run-start", runId: "run-args-1", prompt: "call read_project {}", mode: "agent" });
    expect((await ended("run-args-1")).ok).toBe(true);
    expect(JSON.parse(readFileSync(configLog, "utf8").trim())).toEqual({ command: process.execPath, args: [CONNECTOR, "connector"] });
    expect(editor.calls.map((call) => call.tool)).toEqual(["read_project"]);
  });

  it("passes a long brief to the agent whole, on stdin, and refuses one past the limit instead of cutting it", async () => {
    await setup();
    // About 2,400 words, like a real brief, plus the call the fake agent acts on.
    const brief = Array.from({ length: 400 }, (_, index) => `Line ${index}: cut on the drum hit, keep the F of Four.`).join("\n");
    const prompt = `say Got it\n${brief}\nEND OF BRIEF`;
    expect(prompt.length).toBeGreaterThan(20_000);
    editor.send({ type: "run-start", runId: "run-long-1", prompt, mode: "agent" });
    expect((await ended("run-long-1")).ok).toBe(true);
    const sent = logged()[0].prompt;
    expect(sent).toContain(brief);
    expect(logged()[0].argv.join(" ")).not.toContain("Line 399");
    // Prompt 24: no "I read:" restatement is asked for, long or short.
    expect(sent).not.toMatch(/I read:/);
    expect(sent.trimEnd().endsWith("END OF BRIEF")).toBe(true);

    editor.send({ type: "run-start", runId: "run-long-2", prompt: "x".repeat(MAX_PROMPT + 1), mode: "agent" });
    const refused = await ended("run-long-2");
    expect(refused.ok).toBe(false);
    expect(refused.text).toMatch(/200,001 characters long; the most is 200,000/);
    expect(logged()).toHaveLength(1);
  });

  it("enforces the editor's mode on a panel run, and says so in the step", async () => {
    await setup();
    editor.send({ type: "mode", mode: "ask" });
    await until(() => editor.relay.getMode(), "ask");
    editor.send({ type: "run-start", runId: "run-ask-1", prompt: "call edit_cut {\"ranges\":[{\"start\":1,\"end\":2}]}", mode: "ask" });
    expect((await ended("run-ask-1")).ok).toBe(true);
    expect(events("run-ask-1").find((event) => event.kind === "step-end")).toEqual({ kind: "step-end", id: "toolu_fake_1", ok: false, refused: "ask", text: "Ask mode: this would change the edit, so it was not done. Switch to Agent or Plan." });
    expect(editor.calls).toEqual([]);
    expect(logged()[0].system).toMatch(/Mode: Ask\./);
  });

  it("applies a plan in Plan mode as one request, in its own version", async () => {
    await setup();
    editor.send({ type: "mode", mode: "plan" });
    await until(() => editor.relay.getMode(), "plan");
    editor.send({ type: "run-start", runId: "run-apply-1", prompt: "Tighten it", mode: "plan", apply: { steps: ["call edit_cut {\"ranges\":[{\"start\":1,\"end\":2}]}", "call edit_pace {\"factor\":1.1}"], versionId: "v-plan" } });
    expect((await ended("run-apply-1")).ok).toBe(true);
    expect(editor.calls).toEqual([
      { tool: "edit_cut", args: { ranges: [{ start: 1, end: 2 }], versionId: "v-plan" }, turn: "run-apply-1" },
      { tool: "edit_pace", args: { factor: 1.1, versionId: "v-plan" }, turn: "run-apply-1" },
    ]);
    expect(logged()[0].prompt).toMatch(/^The person approved this plan[\s\S]*1\. call edit_cut[\s\S]*The request was: Tighten it/);
  });

  it("stops the whole process tree, and runs one request at a time", async () => {
    await setup();
    editor.send({ type: "run-start", runId: "run-long-1", prompt: "say Working\nsleep 60000", mode: "agent" });
    await editor.waitFor((message) => message.type === "run" && message.runId === "run-long-1" && (message.event as { kind: string }).kind === "say");
    editor.send({ type: "run-start", runId: "run-second-1", prompt: "say hi", mode: "agent" });
    expect((await ended("run-second-1")).text).toBe("Another request is still running. Stop it first, or wait for it to finish.");
    const started = Date.now();
    editor.send({ type: "run-stop", runId: "run-long-1" });
    expect(await ended("run-long-1", 10_000)).toMatchObject({ kind: "end", ok: false, stopped: true, text: "Stopped." });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(runs.busy()).toBeNull();
  });

  it("retries the same request, and continues a session with --resume", async () => {
    await setup();
    const request = { type: "run-start", prompt: "say first", mode: "agent" };
    editor.send({ ...request, runId: "run-first-1" });
    await ended("run-first-1");
    const sessionId = events("run-first-1").find((event) => event.kind === "session")!.sessionId as string;
    editor.send({ ...request, runId: "run-retry-1" });
    expect((await ended("run-retry-1")).ok).toBe(true);
    editor.send({ type: "run-start", runId: "run-continue-1", prompt: "say again", mode: "agent", resume: sessionId });
    expect((await ended("run-continue-1")).ok).toBe(true);
    const [first, retry, resumed] = logged();
    expect(retry.prompt).toBe(first.prompt);
    expect(first.argv).not.toContain("--resume");
    expect(resumed.argv[resumed.argv.indexOf("--resume") + 1]).toBe(sessionId);
    expect(events("run-continue-1").find((event) => event.kind === "session")!.sessionId).toBe(sessionId);
  });

  it("says when the run found the agent signed out", async () => {
    await setup();
    editor.send({ type: "run-start", runId: "run-signed-out-1", prompt: "signedout", mode: "agent" });
    expect(await ended("run-signed-out-1")).toEqual({ kind: "end", ok: false, exitCode: 1, text: "Not logged in · Please run /login", signedOut: true });
    expect(editor.received.filter((message) => message.type === "agent-cli").at(-1)).toMatchObject({ state: "signed-out" });
  });

  it("builds Codex's command with the connector, read-only sandbox and resume", () => {
    const { args, stdin } = cliArgs("codex", { mcpConfig: "/x/mcp.json", connector: "/c/cobble-mcp.mjs", sessionFile: "/s.json", key: "k", system: "SYS", prompt: "Do it", resume: "thread-1" });
    expect(stdin).toBeUndefined();
    expect(args.slice(0, 5)).toEqual(["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only"]);
    expect(args).toContain('mcp_servers.cobble.args=["/c/cobble-mcp.mjs"]');
    expect(args.slice(-3)).toEqual(["resume", "thread-1", "SYS\n\n---\n\nDo it"]);
  });
  it("knows only the listed models", () => {
    expect(AGENT_MODELS.map((model) => model.id)).toEqual(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"]);
    expect(AGENT_MODELS.every((model) => isAgentModel(model.id))).toBe(true);
    for (const bad of ["", "opus", "claude-opus-5-5 --dangerously-skip-permissions", "claude-opus-5-5;rm -rf /", 5, null, undefined, {}]) expect(isAgentModel(bad)).toBe(false);
  });

  it("passes a listed model to Claude Code, drops anything else, and never gives Codex one", () => {
    const base = { mcpConfig: "/x/mcp.json", connector: "/c/cobble-mcp.mjs", sessionFile: "/s.json", key: "k", system: "SYS", prompt: "Do it" };
    const claude = cliArgs("claude", { ...base, model: "claude-sonnet-5-5" }).args;
    expect(claude[claude.indexOf("--model") + 1]).toBe("claude-sonnet-5-5");
    expect(claude.filter((arg) => arg === "--model")).toHaveLength(1);
    for (const model of [undefined, "", "gpt-5", "claude-opus-5-5 --verbose", "--resume"]) {
      const args = cliArgs("claude", { ...base, model }).args;
      expect(args).not.toContain("--model");
      if (model) expect(args.some((arg) => arg.includes(model))).toBe(false);
    }
    // Prompt 24: each turn forks its session (--fork-session), and the reply streams (--include-partial-messages).
    const forked = cliArgs("claude", { ...base, resume: "session-1234", fork: true }).args;
    expect(forked.join(" ")).toContain("--resume session-1234 --fork-session");
    expect(forked).toContain("--include-partial-messages");
    expect(cliArgs("claude", { ...base, fork: true }).args).not.toContain("--fork-session");
    // Every tool the bridge offers is allowed, the views (canvas) tools included: prompt 24's refusals came from a
    // bridge started before them, not from this list.
    const allowed = cliArgs("claude", base).args.find((arg) => arg.startsWith("--allowedTools="))!;
    for (const tool of ["canvas_create", "canvas_update", "canvas_read", "canvas_look", "canvas_templates", "plan_set"]) expect(allowed).toContain(`mcp__cobble__${tool}`);
    const resumed = cliArgs("claude", { ...base, model: "claude-haiku-5-5", resume: "session-1234" }).args;
    expect(resumed[resumed.indexOf("--resume") + 1]).toBe("session-1234");
    expect(resumed[resumed.indexOf("--model") + 1]).toBe("claude-haiku-5-5");
    const codex = cliArgs("codex", { ...base, model: "claude-opus-5-5", resume: "thread-1" }).args;
    expect(codex).not.toContain("--model");
    expect(codex.some((arg) => arg.includes("claude-opus-5-5"))).toBe(false);
    expect(codex.slice(-3)).toEqual(["resume", "thread-1", "SYS\n\n---\n\nDo it"]);
  });

  it("starts a run with the model the editor sent, ignores an unknown one, and still resumes", async () => {
    await setup();
    editor.send({ type: "run-start", runId: "run-model-1", prompt: "say first", mode: "agent", model: "claude-opus-5-5" });
    await ended("run-model-1");
    const sessionId = events("run-model-1").find((event) => event.kind === "session")!.sessionId as string;
    editor.send({ type: "run-start", runId: "run-model-2", prompt: "say again", mode: "agent", model: "claude-opus-5-5 --dangerously-skip-permissions" });
    expect((await ended("run-model-2")).ok).toBe(true);
    editor.send({ type: "run-start", runId: "run-model-3", prompt: "say more", mode: "agent", model: "claude-fable-5-2", resume: sessionId });
    expect((await ended("run-model-3")).ok).toBe(true);
    const [first, unknown, resumed] = logged();
    expect(first.argv[first.argv.indexOf("--model") + 1]).toBe("claude-opus-5-5");
    expect(unknown.argv).not.toContain("--model");
    expect(unknown.argv.some((arg) => arg.includes("dangerously"))).toBe(false);
    expect(resumed.argv[resumed.argv.indexOf("--resume") + 1]).toBe(sessionId);
    expect(resumed.argv[resumed.argv.indexOf("--model") + 1]).toBe("claude-fable-5-2");
  });
});
