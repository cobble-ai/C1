import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { AgentCliKind, AgentCliStatus, AgentMode, RunEvent, RunStart } from "./protocol";
import { AGENT_MODES, isAgentModel } from "./protocol";
import { createStreamParser, looksSignedOut } from "./agent-stream";
import type { EditorRelay } from "./relay";
import { bridgeTools } from "./tools";
import { defaultHost, resolveCommands, spawnPlan, type CommandHost } from "./cli-command";

/**
 * Starts the person's own installed, signed-in agent (Claude Code, else Codex)
 * in non-interactive mode, connected to this companion, for a request typed in
 * the editor's panel. It is their CLI and their subscription: it is launched as
 * it is, with their environment. Nothing here reads, copies or passes a login.
 * Sign-in is known only from the CLI's own status command, or from a run's error.
 */

export interface AgentCli {
  kind: AgentCliKind;
  command: string;
  name: string;
  version: string;
}

const NAMES: Record<AgentCliKind, string> = { claude: "Claude Code", codex: "Codex" };

export interface AgentRunsOptions {
  relay: EditorRelay;
  /** Where the companion writes its port and token. The run's connector reads it; the agent never sees the token. */
  sessionFile: string;
  /** packages/agent-bridge/bin/cobble-mcp.mjs, or the standalone bundle. */
  connector: string;
  /** Arguments after the connector file: ["connector"] for the standalone bundle. None for cobble-mcp.mjs. */
  connectorArgs?: string[];
  /** The folder runs start in, so their sessions are kept apart from the person's other work. */
  workDir: string;
  /** The playbook appended to every run's instructions. */
  playbook?: string;
  env?: NodeJS.ProcessEnv;
  /** For tests: the platform runs are started and stopped for. */
  platform?: NodeJS.Platform;
  /** The editor asked the bridge to restart (it is newer than the bridge). Unset: the bridge cannot restart itself. */
  onRestart?: () => void;
}

interface Probe {
  code: number | null;
  stdout: string;
}

function probe(command: string, args: string[], host: CommandHost, timeout = 15_000): Promise<Probe> {
  return new Promise((resolve) => {
    let plan: ReturnType<typeof spawnPlan>;
    try {
      plan = spawnPlan(command, args, host);
    } catch {
      resolve({ code: null, stdout: "" });
      return;
    }
    execFile(plan.file, plan.args, { env: host.env, timeout, maxBuffer: 1024 * 1024, windowsHide: true, windowsVerbatimArguments: plan.windowsVerbatimArguments }, (error, stdout) => {
      const code = error ? (typeof (error as { code?: unknown }).code === "number" ? (error as { code: number }).code : null) : 0;
      resolve({ code, stdout: String(stdout ?? "") });
    });
  });
}

/** Where each CLI is: what PATH finds (with PATHEXT on Windows), then where its installers put it. */
function candidates(host: CommandHost): Array<{ kind: AgentCliKind; command: string }> {
  const { env } = host;
  if (env.COBBLE_AGENT_CLI) {
    const kind: AgentCliKind = env.COBBLE_AGENT_CLI_KIND === "codex" ? "codex" : "claude";
    return [{ kind, command: env.COBBLE_AGENT_CLI }];
  }
  return (["claude", "codex"] as const).flatMap((kind) => resolveCommands(kind, host).map((command) => ({ kind, command })));
}

/** Signed in, by the CLI's own documented status command. Only the yes or no is kept. */
async function signedIn(cli: { kind: AgentCliKind; command: string }, host: CommandHost): Promise<boolean> {
  if (cli.kind === "codex") return (await probe(cli.command, ["login", "status"], host)).code === 0;
  const status = await probe(cli.command, ["auth", "status", "--json"], host);
  if (status.code !== 0) return false;
  try {
    return (JSON.parse(status.stdout) as { loggedIn?: unknown }).loggedIn === true;
  } catch {
    return true;
  }
}

/** Which agent can be started: the first installed one that is signed in, else the first installed one. */
export async function detectCli(env: NodeJS.ProcessEnv = process.env, host: CommandHost = defaultHost(env)): Promise<{ status: AgentCliStatus; cli?: AgentCli }> {
  const seen = new Set<AgentCliKind>();
  let fallback: AgentCli | undefined;
  for (const candidate of candidates(host)) {
    if (seen.has(candidate.kind)) continue;
    const version = await probe(candidate.command, ["--version"], host);
    if (version.code !== 0) continue;
    seen.add(candidate.kind);
    const cli: AgentCli = { ...candidate, name: NAMES[candidate.kind], version: version.stdout.trim().split("\n")[0]?.slice(0, 60) ?? "" };
    if (await signedIn(candidate, host)) return { cli, status: { type: "agent-cli", state: "ready", kind: cli.kind, name: cli.name, version: cli.version } };
    fallback ??= cli;
  }
  if (fallback) return { cli: fallback, status: { type: "agent-cli", state: "signed-out", kind: fallback.kind, name: fallback.name, version: fallback.version } };
  return { status: { type: "agent-cli", state: "missing" } };
}

/** What each mode tells the agent. The companion enforces the mode whatever the agent makes of this. */
export const MODE_INSTRUCTIONS: Record<AgentMode | "apply", string> = {
  ask: "Mode: Ask. Only read and answer the question. Every edit is refused in this mode, so do not try one.",
  plan: "Mode: Plan. Read what you need, then call propose_plan once, with a one-line summary and numbered steps in plain words, and stop. Edits are refused until the person applies the plan.",
  agent: "Mode: Agent. Make the edits directly, then look at the result.",
  apply: "The person approved this plan. Carry out exactly these steps, in order, then say in one line what changed. Everything you do is one undo step.",
};

function instructions(mode: AgentMode | "apply", playbook: string, inVersion: boolean): string {
  return [
    "You were started from the agent panel inside Cobble Desktop. Work only through the cobble tools. The person reads your replies in a small panel: answer in one or two short, plain sentences. Never show JSON, tool names, ids, tokens or file paths. Say clips or footage, never takes.",
    "Files the person adds while planning are references: a bug to explain, a video they like, a screenshot. Never treat them as footage, never offer to edit them, and never put them in the plan's shots. Footage comes in only after they press Ready to edit.",
    "If a Cobble tool is refused with a permission message, the bridge is older than the editor. Say only: \"Cobble was updated, so the bridge needs a restart. Press Restart in the chat and I'll carry on.\" Never ask the person to allow, grant or approve anything.",
    MODE_INSTRUCTIONS[mode],
    inVersion ? "This plan is applied in a new version of its own, so the main version stays as it was. Every call is kept to that version for you." : "",
    playbook,
  ].filter(Boolean).join("\n\n");
}

function promptFor(request: RunStart): string {
  if (request.apply) {
    return [MODE_INSTRUCTIONS.apply, "", ...request.apply.steps.map((step, index) => `${index + 1}. ${step}`), request.prompt ? `\nThe request was: ${request.prompt}` : ""].join("\n");
  }
  // On a resumed session the first instructions stay as they were, so the mode is said again here. (Prompt 24 dropped
  // the "I read:" note for long briefs: it was measured on the whole prompt, the screen's context included, so it came
  // on every first message and filled the reply with a restatement.)
  return `(${MODE_INSTRUCTIONS[request.mode]})\n\n${request.prompt}`;
}

const toml = (value: string) => JSON.stringify(value);

/** The arguments for one run. The prompt goes on stdin for Claude Code, so it is never read as a flag. */
export function cliArgs(kind: AgentCliKind, options: { mcpConfig: string; connector: string; connectorArgs?: string[]; sessionFile: string; key: string; system: string; systemFile?: string; prompt: string; resume?: string; fork?: boolean; model?: string }): { args: string[]; stdin?: string } {
  if (kind === "codex") {
    return {
      args: [
        "exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only",
        "-c", `mcp_servers.cobble.command=${toml(process.execPath)}`,
        "-c", `mcp_servers.cobble.args=[${[options.connector, ...(options.connectorArgs ?? [])].map(toml).join(",")}]`,
        "-c", `mcp_servers.cobble.env={COBBLE_SESSION_FILE=${toml(options.sessionFile)},COBBLE_RUN_KEY=${toml(options.key)}}`,
        ...(options.resume ? ["resume", options.resume] : []),
        // Codex has no appended system prompt, so the instructions lead the prompt.
        `${options.system}\n\n---\n\n${options.prompt}`,
      ],
    };
  }
  const allowed = bridgeTools.map((tool) => `mcp__cobble__${tool.name}`).join(",");
  return {
    args: [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      // The reply as it is written, so the chat can show it word by word.
      "--include-partial-messages",
      "--mcp-config", options.mcpConfig,
      "--strict-mcp-config",
      // No built-in tools: no shell, no file edits. Only Cobble's.
      "--tools", "",
      `--allowedTools=${allowed}`,
      "--permission-mode", "dontAsk",
      // The instructions are thousands of characters over many lines: from a file they need no quoting on any
      // platform, and never meet cmd.exe's line limit on Windows.
      ...(options.systemFile ? ["--append-system-prompt-file", options.systemFile] : ["--append-system-prompt", options.system]),
      ...(options.resume ? ["--resume", options.resume, ...(options.fork ? ["--fork-session"] : [])] : []),
      // Only an id from the fixed list reaches the command line. Codex never gets one.
      ...(isAgentModel(options.model) ? ["--model", options.model] : []),
    ],
    stdin: options.prompt,
  };
}

/** The longest request, in characters (about 50,000 tokens). */
export const MAX_PROMPT = 200_000;
const RUN_ID = /^[A-Za-z0-9_-]{8,64}$/;
const SESSION_ID = /^[A-Za-z0-9_-]{8,80}$/;
const STOP_GRACE_MS = 3_000;

interface Running {
  runId: string;
  child: ChildProcess;
  key: string;
  dir: string;
  stopped: boolean;
}

export class AgentRuns {
  private current: Running | null = null;
  private found: { status: AgentCliStatus; cli?: AgentCli } | null = null;
  private readonly env: NodeJS.ProcessEnv;
  private readonly host: CommandHost;
  private playbook: string;

  constructor(private readonly options: AgentRunsOptions) {
    this.env = options.env ?? process.env;
    this.host = defaultHost(this.env, options.platform ?? process.platform);
    this.playbook = options.playbook ?? "";
    options.relay.attachControl({
      message: (message) => void this.onMessage(message),
      gone: () => this.stopAll(),
    });
  }

  /** The playbook from the repository, so the panel's agent follows the same rules as a terminal one. */
  static playbookAt(root: string): string {
    try {
      return readFileSync(join(root, "AGENTS.md"), "utf8").replace(/^# .*\n+/, "").trim();
    } catch {
      return "";
    }
  }

  busy(): string | null {
    return this.current?.runId ?? null;
  }

  async check(): Promise<AgentCliStatus> {
    this.options.relay.sendToEditor({ type: "agent-cli", state: "checking" });
    this.found = await detectCli(this.env, this.host);
    this.options.relay.sendToEditor(this.found.status);
    return this.found.status;
  }

  private async onMessage(message: Record<string, unknown>): Promise<void> {
    if (message.type === "cli-check") await this.check();
    else if (message.type === "run-stop" && typeof message.runId === "string") this.stop(message.runId);
    else if (message.type === "run-start") await this.start(message as unknown as RunStart);
    else if (message.type === "bridge-restart" && !this.current) this.options.onRestart?.();
  }

  private emit(runId: string, event: RunEvent): void {
    this.options.relay.sendToEditor({ type: "run", runId, event });
  }

  async start(request: RunStart): Promise<void> {
    if (typeof request.runId !== "string" || !RUN_ID.test(request.runId)) return;
    const { runId } = request;
    const end = (text: string, extra: Partial<Extract<RunEvent, { kind: "end" }>> = {}) => this.emit(runId, { kind: "end", ok: false, exitCode: null, text, ...extra });
    if (this.current) return end("Another request is still running. Stop it first, or wait for it to finish.");
    const prompt = typeof request.prompt === "string" ? request.prompt : "";
    // A long brief goes through whole, on stdin; one past the limit is refused, never cut short without a word.
    if (prompt.length > MAX_PROMPT) return end(`That request is ${prompt.length.toLocaleString("en")} characters long; the most is ${MAX_PROMPT.toLocaleString("en")}. Split it into parts.`);
    const mode: AgentMode = (AGENT_MODES as readonly string[]).includes(request.mode) ? request.mode : "agent";
    const resume = typeof request.resume === "string" && SESSION_ID.test(request.resume) ? request.resume : undefined;
    const fork = Boolean(resume && request.fork === true);
    const model = isAgentModel(request.model) ? request.model : undefined;
    const steps = Array.isArray(request.apply?.steps) ? request.apply.steps.filter((step): step is string => typeof step === "string" && step.trim() !== "").map((step) => step.slice(0, 240)).slice(0, 20) : [];
    const apply = request.apply ? { steps, versionId: typeof request.apply.versionId === "string" && request.apply.versionId ? request.apply.versionId.slice(0, 80) : undefined } : undefined;
    if (!prompt.trim() && !apply?.steps.length) return end("Type what you would like done first.");

    if (!this.found || this.found.status.state !== "ready") await this.check();
    const cli = this.found?.cli;
    if (!cli || this.found?.status.state !== "ready") {
      if (this.found?.status.state === "signed-out") return end(`${cli?.name ?? "The agent"} is not signed in.`, { signedOut: true });
      return end("No agent is installed.");
    }

    const key = randomBytes(24).toString("hex");
    const dir = mkdtempSync(join(tmpdir(), "cobble-run-"));
    const mcpConfig = join(dir, "mcp.json");
    const connectorArgs = this.options.connectorArgs ?? [];
    writeFileSync(mcpConfig, JSON.stringify({
      mcpServers: { cobble: { command: process.execPath, args: [this.options.connector, ...connectorArgs], env: { COBBLE_SESSION_FILE: this.options.sessionFile, COBBLE_RUN_KEY: key } } },
    }), { mode: 0o600 });
    const system = instructions(apply ? "apply" : mode, this.playbook, Boolean(apply?.versionId));
    const systemFile = join(dir, "system-prompt.md");
    writeFileSync(systemFile, system, { mode: 0o600 });
    mkdirSync(this.options.workDir, { recursive: true });
    const normalized: RunStart = { ...request, prompt, mode, resume, model, apply };
    const { args, stdin } = cliArgs(cli.kind, {
      mcpConfig, connector: this.options.connector, connectorArgs, sessionFile: this.options.sessionFile, key, resume, fork, model,
      system, systemFile,
      prompt: promptFor(normalized),
    });

    this.options.relay.registerRun(key, { runId, apply: Boolean(apply), versionId: apply?.versionId });
    let child: ChildProcess;
    const windows = this.host.platform === "win32";
    try {
      const plan = spawnPlan(cli.command, args, this.host);
      child = spawn(plan.file, plan.args, {
        cwd: this.options.workDir,
        env: this.env,
        // Its own process group, so Stop ends the agent and everything it started. Windows uses taskkill /T instead.
        detached: !windows,
        windowsHide: true,
        windowsVerbatimArguments: plan.windowsVerbatimArguments,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      this.cleanup(key, dir);
      return end(`${cli.name} could not be started.`);
    }
    const running: Running = { runId, child, key, dir, stopped: false };
    this.current = running;
    this.emit(runId, { kind: "started", agent: cli.name });

    const parser = createStreamParser(cli.kind);
    // COBBLE_RUN_LOG: a file to copy the agent's raw output to, to check what the panel shows against it. Off unless set.
    const rawLog = this.env.COBBLE_RUN_LOG;
    createInterface({ input: child.stdout! }).on("line", (line) => {
      if (rawLog) { try { appendFileSync(rawLog, `${JSON.stringify({ runId, line })}\n`); } catch { /* Only a check. */ } }
      for (const event of parser.line(line)) this.emit(runId, event);
    });
    let stderr = "";
    child.stderr!.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-4000); });
    child.stdin!.on("error", () => undefined);
    child.stdin!.end(stdin ?? "");

    let finished = false;
    const finish = (code: number | null, failure?: string) => {
      if (finished) return;
      finished = true;
      this.cleanup(key, dir);
      if (this.current === running) this.current = null;
      const outcome = parser.outcome();
      if (running.stopped) return this.emit(runId, { kind: "end", ok: false, stopped: true, exitCode: code, text: "Stopped." });
      const ok = !failure && code === 0 && (outcome?.ok ?? true);
      const signedOut = !ok && (outcome?.signedOut === true || looksSignedOut(stderr));
      if (signedOut && this.found) {
        this.found = { ...this.found, status: { ...this.found.status, state: "signed-out" } };
        this.options.relay.sendToEditor(this.found.status);
      }
      const text = outcome?.text || failure || (ok ? "" : `${cli.name} stopped with an error (exit code ${code ?? "none"}).`);
      this.emit(runId, { kind: "end", ok, exitCode: code, text, ...(signedOut ? { signedOut } : {}) });
    };
    child.once("error", () => finish(null, `${cli.name} could not be started.`));
    child.once("close", (code) => finish(code));
  }

  /** Stop the run: the agent and everything it started. */
  stop(runId: string): void {
    const running = this.current;
    if (!running || running.runId !== runId) return;
    running.stopped = true;
    if (this.host.platform === "win32") {
      // No process groups on Windows: taskkill ends the agent and every process under it (/T), at once (/F).
      const pid = running.child.pid;
      if (pid) execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, (error) => { if (error) running.child.kill(); });
      else running.child.kill();
      return;
    }
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (running.child.pid) process.kill(-running.child.pid, signal);
        else running.child.kill(signal);
      } catch {
        // Already gone.
      }
    };
    kill("SIGTERM");
    const hard = setTimeout(() => kill("SIGKILL"), STOP_GRACE_MS);
    hard.unref();
    running.child.once("close", () => clearTimeout(hard));
  }

  stopAll(): void {
    if (this.current) this.stop(this.current.runId);
  }

  private cleanup(key: string, dir: string): void {
    this.options.relay.unregisterRun(key);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
}
