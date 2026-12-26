import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { AgentCliKind, AgentCliStatus, AgentMode, BlindStart, BlindTask, BuddyStart, RunEvent, RunStart } from "./protocol";
import { AGENT_MODES, isAgentModel } from "./protocol";
import { createStreamParser, looksSignedOut } from "./agent-stream";
import type { EditorRelay } from "./relay";
import { bridgeTools } from "./tools";
import { BUDDY_RUN_TOOLS } from "./tools-buddy";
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
export function cliArgs(kind: AgentCliKind, options: { mcpConfig: string; connector: string; connectorArgs?: string[]; sessionFile: string; key: string; system: string; systemFile?: string; prompt: string; resume?: string; fork?: boolean; model?: string; only?: readonly string[]; web?: boolean }): { args: string[]; stdin?: string } {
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
  const allowed = [...(options.only ?? bridgeTools.map((tool) => tool.name)).map((name) => `mcp__cobble__${name}`), ...(options.web ? ["WebSearch"] : [])].join(",");
  return {
    args: [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      // The reply as it is written, so the chat can show it word by word.
      "--include-partial-messages",
      "--mcp-config", options.mcpConfig,
      "--strict-mcp-config",
      // No built-in tools: no shell, no file edits. Only Cobble's, and web search for a buddy run.
      "--tools", options.web ? "WebSearch" : "",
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

/** What a run that looks for ideas is told (prompt 26). The rules it must not break are also checked by the editor. */
export const BUDDY_INSTRUCTIONS = [
  "You were started by Cobble Desktop, by itself, to leave the person at most 3 honest starting points for their next video on Home. Nobody is reading along: work through the cobble tools, then end with one short line. Say clips or footage, never takes.",
  "What you know about the person is what memory_read and read_past_videos say, and nothing else. Never present a guess about them as a fact, not even a likely one, and never write an opinion or a feeling for them. Where a fact is missing, the idea carries one tiny question instead.",
  "Every idea names its sources. No source, no idea: fewer ideas, or none, is a good answer. The best idea joins something real from their life with something that is working for a creator they saved.",
  "From creators take structure only (how it opens, how it is built, its length, its pace), never their words, their story or their claims.",
  "An idea is one plain line about the video, not a hook, not a script. Use no number that its sources don't have.",
].join("\n\n");

/** The back and forth on Home (prompt 28): the person tapped or typed something, and waits for one short thing back. */
export const TALK_INSTRUCTIONS = [
  "You are Cobble, texting with a person about what their next short video could be. They are looking at the screen, so be quick: everything you may use is in the message, and one call to the ideas tool is usually all you need.",
  "Say one thing at a time, in a few plain words, like a friend who is good at this. Never more than 20 words in a message. No lists, no exclamation marks, no pep talk, no praise. Say clips or footage, never takes.",
  "What you know about the person is what the message says they said or made, and nothing else. Never present a guess about them as a fact, and never write an opinion or a feeling for them. Where a fact is missing, the idea carries one tiny question instead.",
  "Every idea names its sources by id. No source, no idea. From creators take structure only, never their words, story or claims. Use no number its sources don't have, and never predict how a video will do.",
  "An idea is one plain line about the video, at most 12 words. Not a hook, not a script.",
].join("\n\n");

/** What each blind run is told. It never hears of the plan, the brief or the project: it is not told they exist. */
export const BLIND_INSTRUCTIONS: Record<BlindTask, string> = {
  "first-watch": [
    "You are someone scrolling short videos on a phone, and you have edited many good ones yourself. You come across one video you know nothing about. You are given sheets of frames from it with the time above each frame, the words that are said with their times, the captions the editor placed, and measurements of its sound. That is everything you know. You don't know who made it or how.",
    "Work in this order, and write the answer in this order.",
    "First look, without judging. \"shots\": every shot, from one cut to the next: when it starts and ends, what it shows in a few plain words, whether somebody in it talks to the camera (\"speaker\"), where their head is (\"head\": \"good\", \"cut\" when the top of the head or the eyes are outside the picture, \"low\" when the face is in the lower half or there is a big empty area above it, \"small\", \"large\", \"none\" when nobody talks to the camera), and whether the picture fits the words said then (\"fits\"). \"texts\": every piece of writing: when it is up, its exact words, and its kind: \"caption\" (the words being said, running along), \"title\" (a heading), \"graphic\" (a number, a name, a list), \"chart\" (bars or a line; give how many values it has as \"values\"), or \"scene\" (really there in the filmed place, like a sign or a blackboard). Join captions that follow each other into one entry per sentence. In a long video keep each list under 40 entries: join neighbouring shots that show the same thing, and leave out captions that only repeat the words said. Then \"about\": one sentence, what the video is about and what its point is.",
    "Then answer this checklist in \"faults\". Compare the times you wrote down with the times the words are said. Every fault stands on something in \"shots\" or \"texts\", with its time, and says what a viewer sees there.",
    [
      "two-things: two things to read at the same time, or a title that says something else than the voice does at that moment.",
      "early: a number, a word or a picture that gives away what is said later, so there is nothing left to wait for. Compare: when does it appear, when is it said?",
      "too-much: more writing than there is time to take in, or a graphic with many parts for something simple.",
      "chart: a chart where one number, or the person's face, would have said it better.",
      "not-shown: something you could film or record is talked about (a product, a place, a person, an action) for more than a moment, and the picture shows none of it, only the speaker.",
      "wrong-picture: a picture that has nothing to do with the words, or a speaker's mouth moving to other words.",
      "still: the same picture for longer than about 4 seconds with nothing new in it, unless the moment is worth staying in.",
      "framing: a talking face that is cut off, low, very small, or at the edge, or a big empty area where nothing is.",
      "dark: a face or a shot too dark to see on a phone.",
      "alike: a cut between two pictures that are almost the same.",
      "movement: things that jump, bounce, spin or fly in, or zooms that come so often that they tire you.",
      "looks: a drawn thing that looks like a template: dark boxes over the picture, a different style from the rest.",
    ].map((line) => `- ${line}`).join("\n"),
    "Go through all twelve. Name each real fault once for each moment it happens. If you'd have to say \"though it is short\" or \"but that is normal\", it isn't one: a good video has few or none. Speech with a well-framed face is not a fault. A quick video with many cuts is not a fault. The frames are samples, so don't complain that something is missing between them, or about their own size or sharpness.",
    "Then say what you took from it as a viewer. \"opening\": after the first 3 seconds, would you keep watching. \"scroll\": at most 5 moments you would scroll away that the checklist doesn't cover: a slow part or a silence, a confusing jump, a point already made (for \"repeated\", at and end are exactly where the second one is said). \"unclear\": at most 2 things you could not follow the video without. Short videos leave things out: a detail you'd like to know more about is not a problem. \"payoff\": does the ending finish its sentence and fit the opening; asking you to follow for more is a normal ending. Empty lists are fine.",
    "Last, \"post\": would someone with a good eye post it as it is? \"yes\", \"after-fixes\", or \"no\". \"made\": how well it is made, from 1 (careless: it hurts the video) through 3 (fine, nothing special) to 5 (someone who is very good at this made it). Judge how it is made, not whether you like the subject.",
    "Every time is inside the video. Never give percentages or predictions about views, likes or how many people would stay. Call whoever is on screen the speaker or they, never he or she. Plain, short sentences. Answer with one JSON object and nothing else:",
    `{"shots": [{"at": seconds, "end": seconds, "shows": "a few words", "speaker": true or false, "head": "good", "fits": true or false}], "texts": [{"at": seconds, "end": seconds, "words": "exact words", "kind": "caption", "values": number, only for a chart}], "about": "one sentence", "faults": [{"rule": "two-things", "at": seconds, "end": seconds, "why": "one sentence"}], "opening": {"keep": true or false, "why": "one sentence"}, "scroll": [{"at": seconds, "end": seconds, "kind": "slow" or "confusing" or "repeated", "why": "one sentence"}], "unclear": [{"at": seconds, "what": "one sentence"}], "payoff": {"paid": true or false, "at": seconds, "why": "one sentence"}, "post": "yes" or "after-fixes" or "no", "made": 1 to 5}`,
  ].join("\n\n"),
  "same-idea": "You get two descriptions of one video: what its maker meant, and what a viewer understood. The maker's may be only a few words. Say whether the viewer got the maker's point. Different words for the same point are the same; a viewer who left out a detail still got the point; one who caught the subject but not the point, or a different subject, did not. Answer with one JSON object and nothing else: {\"same\": true or false}",
  shots: [
    "You are helping an editor know their footage. You are given sheets of small pictures from someone's own video clips. Above each picture is its number. Pictures with the same first part (4a, 4b) are from the same clip, in order.",
    "For each picture say what is really there, so that somebody who can't see it could choose it for the right words: who or what, doing what, where. A few plain words, the thing it is about first (\"hands typing on a laptop, code on the screen\", \"1000 Users written in chalk on a black door\"). When something is in front of the thing or of the writing, say that too (\"an arm over the word\"). Say only what you see. Don't guess names, feelings or what it is for. Call people the speaker or a person, never he or she.",
    "Also: \"size\", how close the main thing is (\"close\", \"medium\", \"wide\"). \"speaker\": true only when somebody faces the camera and seems to be talking to it. \"words\": writing that can be read there, only the main few words; leave out names, addresses, email addresses, phone numbers and messages of real people. \"x\" and \"y\": the middle of the thing it is about, from 0 to 1, from the left and from the top. \"part\": how much of the picture's width that thing takes, from 0 to 1. \"head\": for a person facing the camera, \"good\", \"cut\" when the eyes or the top of the head are outside the picture, or \"dark\" when the face can't be made out; \"none\" when there is no head in the picture at all. \"setup\": true when it only shows somebody switching the camera on or off, or passing right in front of it.",
    "Every picture gets an entry. Answer with one JSON object and nothing else:",
    `{"pictures": [{"id": "4a", "shows": "a few words", "size": "close", "speaker": false, "words": "", "x": 0.5, "y": 0.5, "part": 0.4, "head": "good", "setup": false}]}`,
  ].join("\n\n"),
  visuals: [
    "You are a very good editor of short videos that people watch on a phone. You get a script, line by line, with the seconds each word is said at, and a log of the person's own footage: what each clip shows, moment by moment. Decide what the viewer sees on each line, before the cut is made.",
    [
      "Understanding first. On every line ask: what would someone want to see here? In this order: their own footage of that very thing; a screen recording or photo of it; something real already in a shot, like words on a wall; the speaker's face.",
      "A picture goes on the exact words it shows, not on the whole line, unless the whole line is about it. It is up for at least 1.2 seconds. It must show what is being said right then. If nothing in the log fits, leave the face: a picture that doesn't fit is worse than none. But look hard first: a laptop for building or an app, a street for leaving, a clock for time are fits when the words are about that. Somebody doing something beats an empty room or a wall: a picture in which nothing happens is weaker than the face.",
      "Words that can be read in a picture will be read. Take such a picture only where they are what is being said, never where another number or name is said, and rather where nothing is in front of them.",
      "Never give away what comes later. The most important picture or number lands on its own word, once.",
      "Pictures cover about a third of the video, spread out, unless the message says otherwise: what it says about the person's own taste wins over everything here. Start on the face when it can be seen, so the viewer knows who is talking; else on somebody who is already doing something. Never open on an empty room, or on somebody still sitting down. Something that takes longer than 4 seconds to say is better in two different pictures than one. Never a clip marked TROUBLE, and never somebody talking to the camera under other words. Don't use the same moment twice.",
      "Where a line's own shot of the speaker is marked TROUBLE (dark, cut-off, no-face), cover as much of that line as you can with a picture that fits.",
      "Framing is how close the speaker is on the lines where the face shows: \"wide\", \"medium\" or \"close\". Mostly medium; close for what matters or is felt. Neighbouring lines differ. \"push\": true, a slow move in, on at most one or two lines: the one that matters most. \"held\": true only when the moment is better with nothing happening.",
      "If a line is about something that could be shown and no clip shows it, and it would really help (the app, the product, the place), put it in \"missing\": at most two, the most useful first. \"what\" is a few plain words that fit in the question \"Got ...?\", like \"a screen recording of the app\". \"kind\" is \"screen\" or \"clip\".",
    ].map((line) => `- ${line}`).join("\n"),
    "Copy \"words\" exactly from the line, and \"clip\" and \"at\" from the log: \"at\" is the second in that clip to start from, best close to where the log says it was seen. Use no other clips. Say why in a few words. Answer with one JSON object and nothing else:",
    `{"lines": [{"line": "the line's id", "pictures": [{"words": "exact words of the line", "clip": "the clip's id", "at": seconds, "why": "a few words"}], "framing": "medium", "push": false, "held": false}], "missing": [{"line": "the line's id", "what": "a screen recording of the app", "words": "the exact words it goes on", "kind": "screen"}]}`,
  ].join("\n\n"),
  "easy-shots": [
    "You help someone who is about to film a short video of themselves with a phone, alone, today. You get their script, line by line. For each line, suggest one shot to show while it is said that is easy to film right there, in a minute: at a desk, at home, outside the door, or a screen recording.",
    "Show what the line says, as literally as you can. One action or one thing, at most ten plain words, starting with what is seen (\"Hands typing on your laptop, from the side\", \"Your phone screen with the app open\"). Nothing that needs another person, a place far away, props to buy, or something that isn't true. No talking to the camera. When their note already says what to film, suggest something that goes with it. Every line gets one, each one different; leave a line out only when nothing honest fits.",
    "Answer with one JSON object and nothing else:",
    `{"shots": [{"line": "the line's id", "shot": "at most ten words", "kind": "screen" or "clip"}]}`,
  ].join("\n\n"),
};

/** The most a blind run is given: characters of text, pictures, and characters of one picture. And the longest answer it gives back. */
const MAX_BLIND = { text: 60_000, images: 40, image: 1_500_000, answer: 60_000 };

/** The arguments for a blind run: no tools, no servers, no settings or memory files, its own instructions only. */
export function blindArgs(systemFile: string, model?: string): string[] {
  return [
    "-p",
    "--output-format", "stream-json",
    "--input-format", "stream-json",
    "--verbose",
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--permission-mode", "dontAsk",
    "--system-prompt-file", systemFile,
    ...(isAgentModel(model) ? ["--model", model] : []),
  ];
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
  /** The blind run, beside the chat's: review_cut waits for it from inside a chat request. */
  private blind: Running | null = null;
  /** The buddy's run, in the background. A request from the person always goes first. */
  private buddy: Running | null = null;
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
    else if (message.type === "blind-start") await this.startBlind(message as unknown as BlindStart);
    else if (message.type === "buddy-start") await this.startBuddy(message as unknown as BuddyStart);
    else if (message.type === "bridge-restart" && !this.current && !this.blind) this.options.onRestart?.();
  }

  private emit(runId: string, event: RunEvent): void {
    this.options.relay.sendToEditor({ type: "run", runId, event });
  }

  async start(request: RunStart): Promise<void> {
    if (typeof request.runId !== "string" || !RUN_ID.test(request.runId)) return;
    const { runId } = request;
    const end = (text: string, extra: Partial<Extract<RunEvent, { kind: "end" }>> = {}) => this.emit(runId, { kind: "end", ok: false, exitCode: null, text, ...extra });
    if (this.current) return end("Another request is still running. Stop it first, or wait for it to finish.");
    // The person comes first: the buddy's run gives way.
    if (this.buddy) this.stop(this.buddy.runId);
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

  /** A run that knows nothing about the project: see BlindStart. */
  async startBlind(request: BlindStart): Promise<void> {
    if (typeof request.runId !== "string" || !RUN_ID.test(request.runId)) return;
    const { runId } = request;
    const end = (text: string, extra: Partial<Extract<RunEvent, { kind: "end" }>> = {}) => this.emit(runId, { kind: "end", ok: false, exitCode: null, text, ...extra });
    if (this.blind) return end("Claude is already watching the video. Wait for it to finish.");
    const system = BLIND_INSTRUCTIONS[request.task];
    const text = typeof request.text === "string" ? request.text : "";
    if (!system || !text.trim() || text.length > MAX_BLIND.text) return end("There is nothing to watch.");
    const images = (Array.isArray(request.images) ? request.images : [])
      .filter((image) => typeof image?.data === "string" && image.data.length <= MAX_BLIND.image && /^image\/(jpeg|png|webp)$/.test(image.mimeType))
      .slice(0, MAX_BLIND.images);
    if (!this.found || this.found.status.state !== "ready") await this.check();
    const cli = this.found?.cli;
    if (!cli || this.found?.status.state !== "ready") return end(this.found?.status.state === "signed-out" ? `${cli?.name ?? "The agent"} is not signed in.` : "No agent is installed.", { signedOut: this.found?.status.state === "signed-out" });
    // Codex always has its own shell and file reading, so a run of it could not be kept blind.
    if (cli.kind !== "claude") return end("The first watch needs Claude Code: Codex can't be started without its own tools, so it would not be blind.");

    // An empty folder of its own, with a name that says nothing.
    const dir = mkdtempSync(join(tmpdir(), "watch-"));
    const rules = mkdtempSync(join(tmpdir(), "watch-rules-"));
    const systemFile = join(rules, "system-prompt.md");
    writeFileSync(systemFile, system, { mode: 0o600 });
    const done = () => { for (const folder of [dir, rules]) rmSync(folder, { recursive: true, force: true }); };
    let child: ChildProcess;
    try {
      const plan = spawnPlan(cli.command, blindArgs(systemFile, request.model), this.host);
      child = spawn(plan.file, plan.args, { cwd: dir, env: this.env, detached: this.host.platform !== "win32", windowsHide: true, windowsVerbatimArguments: plan.windowsVerbatimArguments, stdio: ["pipe", "pipe", "pipe"] });
    } catch {
      done();
      return end(`${cli.name} could not be started.`);
    }
    const running: Running = { runId, child, key: "", dir, stopped: false };
    this.blind = running;
    this.emit(runId, { kind: "started", agent: cli.name });
    const parser = createStreamParser(cli.kind, MAX_BLIND.answer);
    createInterface({ input: child.stdout! }).on("line", (line) => { parser.line(line); });
    let stderr = "";
    child.stderr!.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-4000); });
    child.stdin!.on("error", () => undefined);
    const content = [...images.map((image) => ({ type: "image", source: { type: "base64", media_type: image.mimeType, data: image.data } })), { type: "text", text }];
    child.stdin!.end(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
    let finished = false;
    const finish = (code: number | null, failure?: string) => {
      if (finished) return;
      finished = true;
      done();
      if (this.blind === running) this.blind = null;
      if (running.stopped) return this.emit(runId, { kind: "end", ok: false, stopped: true, exitCode: code, text: "Stopped." });
      const outcome = parser.outcome();
      const ok = !failure && code === 0 && (outcome?.ok ?? false);
      const signedOut = !ok && (outcome?.signedOut === true || looksSignedOut(stderr));
      this.emit(runId, { kind: "end", ok, exitCode: code, text: outcome?.text || failure || (ok ? "" : `${cli.name} stopped with an error (exit code ${code ?? "none"}).`), ...(signedOut ? { signedOut } : {}) });
    };
    child.once("error", () => finish(null, `${cli.name} could not be started.`));
    child.once("close", (code) => finish(code));
  }

  /** A run that turns what the buddy found into ideas: see BuddyStart. */
  async startBuddy(request: BuddyStart): Promise<void> {
    if (typeof request.runId !== "string" || !RUN_ID.test(request.runId)) return;
    const { runId } = request;
    const end = (text: string, extra: Partial<Extract<RunEvent, { kind: "end" }>> = {}) => this.emit(runId, { kind: "end", ok: false, exitCode: null, text, ...extra });
    const prompt = typeof request.prompt === "string" ? request.prompt : "";
    if (!prompt.trim() || prompt.length > MAX_PROMPT) return end("There is nothing to look for.");
    if (this.current || this.buddy) return end("Claude is busy.", { stopped: true });
    if (!this.found || this.found.status.state !== "ready") await this.check();
    const cli = this.found?.cli;
    if (!cli || this.found?.status.state !== "ready") return end("No agent is ready.", { signedOut: this.found?.status.state === "signed-out" });
    // Codex always has its own shell, so nobody watching it is not a run to start by itself.
    if (cli.kind !== "claude") return end("Ideas need Claude Code.");
    if (this.current || this.buddy) return end("Claude is busy.", { stopped: true });

    const key = randomBytes(24).toString("hex");
    const dir = mkdtempSync(join(tmpdir(), "cobble-buddy-"));
    const mcpConfig = join(dir, "mcp.json");
    const connectorArgs = this.options.connectorArgs ?? [];
    writeFileSync(mcpConfig, JSON.stringify({
      mcpServers: { cobble: { command: process.execPath, args: [this.options.connector, ...connectorArgs], env: { COBBLE_SESSION_FILE: this.options.sessionFile, COBBLE_RUN_KEY: key } } },
    }), { mode: 0o600 });
    const systemFile = join(dir, "system-prompt.md");
    const system = request.talk === true ? TALK_INSTRUCTIONS : BUDDY_INSTRUCTIONS;
    writeFileSync(systemFile, system, { mode: 0o600 });
    mkdirSync(this.options.workDir, { recursive: true });
    const { args, stdin } = cliArgs("claude", {
      mcpConfig, connector: this.options.connector, connectorArgs, sessionFile: this.options.sessionFile, key,
      system, systemFile, prompt, only: BUDDY_RUN_TOOLS, web: request.web === true,
      model: isAgentModel(request.model) ? request.model : undefined,
    });
    this.options.relay.registerRun(key, { runId, apply: false, only: BUDDY_RUN_TOOLS });
    let child: ChildProcess;
    try {
      const plan = spawnPlan(cli.command, args, this.host);
      child = spawn(plan.file, plan.args, { cwd: this.options.workDir, env: this.env, detached: this.host.platform !== "win32", windowsHide: true, windowsVerbatimArguments: plan.windowsVerbatimArguments, stdio: ["pipe", "pipe", "pipe"] });
    } catch {
      this.cleanup(key, dir);
      return end(`${cli.name} could not be started.`);
    }
    const running: Running = { runId, child, key, dir, stopped: false };
    this.buddy = running;
    this.emit(runId, { kind: "started", agent: cli.name });
    const parser = createStreamParser(cli.kind);
    const rawLog = this.env.COBBLE_RUN_LOG;
    createInterface({ input: child.stdout! }).on("line", (line) => {
      if (rawLog) { try { appendFileSync(rawLog, `${JSON.stringify({ runId, line })}\n`); } catch { /* Only a check. */ } }
      for (const event of parser.line(line)) if (event.kind !== "say-delta") this.emit(runId, event);
    });
    child.stderr!.resume();
    child.stdin!.on("error", () => undefined);
    child.stdin!.end(stdin ?? "");
    let finished = false;
    const finish = (code: number | null, failure?: string) => {
      if (finished) return;
      finished = true;
      this.cleanup(key, dir);
      if (this.buddy === running) this.buddy = null;
      if (running.stopped) return this.emit(runId, { kind: "end", ok: false, stopped: true, exitCode: code, text: "Stopped." });
      const outcome = parser.outcome();
      const ok = !failure && code === 0 && (outcome?.ok ?? true);
      this.emit(runId, { kind: "end", ok, exitCode: code, text: outcome?.text || failure || "", ...(outcome?.signedOut ? { signedOut: true } : {}) });
    };
    child.once("error", () => finish(null, `${cli.name} could not be started.`));
    child.once("close", (code) => finish(code));
  }

  /** Stop the run: the agent and everything it started. */
  stop(runId: string): void {
    const running = [this.current, this.blind, this.buddy].find((item) => item?.runId === runId);
    if (!running) return;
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
    if (this.blind) this.stop(this.blind.runId);
    if (this.buddy) this.stop(this.buddy.runId);
  }

  private cleanup(key: string, dir: string): void {
    this.options.relay.unregisterRun(key);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
}
