import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { Buddy } from "../../../packages/agent-bridge/src/buddy";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { freePort, startCompanion, type Companion, type Mcp } from "./cobble-bridge";
import { FIXTURE_PATH } from "./global-setup";
import { creatorStandIn } from "./ig-standin";
import { drawnShoot } from "./p27-shoot";
import { LINES as SHOOT_LINES, buildCut, openShoot, setPlan, type Shoot } from "./plan-shoot";
import { openBlank, openSample, videoMenu } from "./home-doors";

/**
 * Prompt 28: every screen a person can reach, and how to open it. Opening is kept apart from measuring
 * (p28-measure.ts), and goes by routes, stores and data-testids, never by copy, so the same list runs on the redesigned
 * app: only an `open` whose screen moved needs changing, and its id stays the same so the two walks can be compared.
 *
 * Screens come in groups that share one seeded page. p28-walk.spec.ts sets a group up, opens its screens in order,
 * and when one fails sets the group up again, so each `open` starts from the group's `rest`, not from the one before.
 *
 * Everything is made up: a founder called Sam, drawn footage (p27-shoot.ts), the stand-in agent and the stand-in
 * Instagram. Nothing goes on the network.
 */

export interface Ctx {
  page: Page;
  base: string;
  port: number;
  shoot: () => Shoot;
  companion?: Companion;
  mcp?: Mcp;
  runs?: AgentRuns;
  /** Whatever a group remembers between its screens (ids). */
  ids: Record<string, string>;
}
export interface Screen {
  id: string;
  name: string;
  group: string;
  open: (ctx: Ctx) => Promise<void>;
  /** Longest this screen may take to open. */
  timeout?: number;
}
export interface Group {
  id: string;
  name: string;
  setUp: (ctx: Ctx) => Promise<void>;
  /** Back to the group's plain screen, before each `open`. */
  rest?: (ctx: Ctx) => Promise<void>;
  tearDown?: (ctx: Ctx) => Promise<void>;
  screens: Screen[];
}

const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/* ------------------------------------------------------------------------------------------------- small helpers -- */

const id = (page: Page, testId: string): Locator => page.getByTestId(testId);
const see = (page: Page, testId: string, timeout = 20_000) => expect(id(page, testId).first()).toBeVisible({ timeout });
const go = (page: Page, hash: string) => page.evaluate((next) => { location.hash = next; }, hash);
const fire = (page: Page, name: string, detail?: unknown) => page.evaluate(([event, data]) => { window.dispatchEvent(new CustomEvent(event as string, { detail: data })); }, [name, detail] as const);

/** Set part of a store by its module and name: the way in that no redesign of the screens changes. */
async function setStore(page: Page, module: string, store: string, patch: Record<string, unknown>): Promise<void> {
  await page.evaluate(async ([path, name, change]) => {
    const loaded = await import(path as string);
    loaded[name as string].setState(change);
  }, [module, store, patch] as const);
}
/** Call one of a store's own actions. */
async function act(page: Page, module: string, store: string, action: string, ...args: unknown[]): Promise<void> {
  await page.evaluate(async ([path, name, verb, input]) => {
    const loaded = await import(path as string);
    await loaded[name as string].getState()[verb as string](...(input as unknown[]));
  }, [module, store, action, args] as const);
}
const UI = ["/src/stores/ui-store.ts", "useUIStore"] as const;
const SCRIPT_VIEW = ["/src/video-plan/script-view-store.ts", "useScriptView"] as const;
const PANEL = ["/src/agent-bridge/agent-panel.ts", "usePanel"] as const;
const CUT = ["/src/video-plan/plan-build-apply.ts", "useCutBuild"] as const;
const WORKSPACE = ["/src/stores/editor-workspace-store.ts", "useEditorWorkspaceStore"] as const;

const projectId = (page: Page) => page.evaluate(async () => (await import("/src/stores/project-store.ts" as string)).useProjectStore.getState().project.id as string);

/* ----------------------------------------------------------------------------------------------------- the seed -- */

export interface SeedOptions {
  /** The person's name and answers from the first run; false: the first run was skipped with nothing filled in. */
  profile?: boolean;
  memory?: boolean;
  idea?: boolean;
  /** Two saved creators in the editor's own copy. With a bridge, its answer replaces them (see `buddyFolder`). */
  creators?: boolean;
  /** Exports of earlier videos: Home's weeks and the Done screen's second question. */
  exports?: boolean;
}

/** Three made-up videos. "Fifty bugs" was edited 7 days ago and exported. */
export const VIDEOS = [
  { id: "p28-video-fifty-bugs", name: "Fifty bugs", editedAgo: 7 * DAY, seconds: 41, plan: { lines: 6, clips: 3, matched: 6, tagged: 6, timelineClips: 9, format: "Storytime" }, exportedAgo: 7 * DAY - 2 * HOUR, picture: 0 },
  { id: "p28-video-settings-page", name: "The settings page I deleted", editedAgo: 2 * DAY, seconds: 0, plan: { lines: 5, clips: 0, matched: 0, tagged: 0, timelineClips: 0, format: "Demo" }, picture: 1 },
  { id: "p28-video-first-users", name: "My first ten users", editedAgo: 14 * DAY, seconds: 58, plan: { lines: 7, clips: 4, matched: 7, tagged: 7, timelineClips: 12, format: "Talking head" }, exportedAgo: 14 * DAY - HOUR, picture: 2 },
] as const;

const MEMORY = [
  { id: "m-p28-1", kind: "life", text: "you left your job in March", said: "I left my job in March", from: { where: "chat", project: "Fifty bugs" }, ago: 12 },
  { id: "m-p28-2", kind: "life", text: "you're building the app alone", said: "I'm building the app alone", from: { where: "chat", project: "My first ten users" }, ago: 15 },
  { id: "m-p28-3", kind: "life", text: "a user called Carl keeps writing to you about bugs", said: "Carl keeps writing to me about bugs", from: { where: "answer", project: "Fifty bugs" }, ago: 8 },
  { id: "m-p28-4", kind: "preference", text: "you don't like jump cuts on your face", said: "no jump cuts on my face please", from: { where: "chat", project: "Fifty bugs" }, ago: 8 },
  { id: "m-p28-5", kind: "preference", text: "you film in the morning by the window", said: "I film in the morning by the window", from: { where: "chat", project: "My first ten users" }, ago: 14 },
  { id: "m-p28-6", kind: "life", text: "the fix for the export bug took you four days", said: "four days", from: { where: "answer", project: "Fifty bugs" }, ago: 7 },
];

/** Before the page's first script: the flags, the profile, memory, the waiting idea, creators and past exports. Once per tab, so a reload keeps what changed. */
export async function seedStorage(page: Page, options: SeedOptions = {}): Promise<void> {
  const now = Date.now();
  const entries: Record<string, unknown> = {
    "openreel-onboarding-complete": "true",
    "openreel-mograph-tour-complete": "true",
    "cobble-profile": { state: { name: options.profile === false ? "" : "Sam", makes: options.profile === false ? [] : ["build-in-public"], cadence: options.profile === false ? null : "few-a-week", firstRunDone: true, firstRunStep: "welcome", connectSkipped: true, updatedAt: 1 }, version: 1 },
  };
  if (options.memory) entries["cobble-memory"] = { lines: MEMORY.map(({ ago, ...line }) => ({ ...line, at: now - ago * DAY })), gone: [], videos: {} };
  if (options.idea) entries["cobble-ideas"] = [{
    id: "idea-p28-1", idea: "Read Carl's bug reports out loud, one card each", why: "He keeps writing to you, and a list is working right now.",
    sources: [
      { kind: "memory", id: "m-p28-3", text: "a user called Carl keeps writing to you about bugs", at: now - 8 * DAY },
      { kind: "reel", id: "p28reelnew1", handle: "reefcity", url: "https://www.instagram.com/reel/p28reelnew1/", postedAt: now - DAY, likes: 4000, times: 4, metric: "likes", count: 4000, known: 8, take: "a list, one item every 3 seconds" },
    ],
    ask: { question: "Which report made you laugh?", answers: ["The login one", "The logo one"] }, at: now - 2 * HOUR, state: "open",
  }];
  if (options.creators) entries["cobble-buddy"] = { creators: CREATORS(now), reels: REELS(now), pending: [] };
  if (options.exports) {
    entries["cobble-journey"] = Object.fromEntries(VIDEOS.flatMap((video) => ("exportedAgo" in video ? [[video.id, { start: "plan", newVideoAt: now - video.exportedAgo - 25 * MINUTE, exports: [{ at: now - video.exportedAgo, file: `${video.name}.mp4`, delivery: "download", seconds: video.seconds }] }]] : [])));
  }
  await page.addInitScript((seeds) => {
    // Init scripts run in every frame; a view's sandbox has no storage.
    if (window !== window.top || sessionStorage.getItem("p28-seeded")) return;
    sessionStorage.setItem("p28-seeded", "1");
    for (const [key, value] of Object.entries(seeds)) localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  }, entries);
}

const CREATORS = (now: number) => [
  { handle: "reefcity", name: "Reef City", savedAt: now - 30 * DAY, checkedAt: now - 2 * HOUR },
  { handle: "tidepooltess", name: "Tidepool Tess", savedAt: now - 20 * DAY, checkedAt: now - 2 * HOUR },
];
const REELS = (now: number) => {
  const reel = (code: string, handle: string, ago: number, likes: number, fresh: boolean) => ({
    code, handle, url: `https://www.instagram.com/reel/${code}/`, postedAt: now - ago * DAY, fresh, foundAt: now - 2 * HOUR, opened: true, readAt: now - 2 * HOUR,
    downloaded: false, used: true, likes, comments: Math.round(likes / 40), views: null, caption: "One coral at a time", questions: [], commentsRead: 4,
  });
  return [
    reel("p28reelnew1", "reefcity", 1, 4000, true), reel("p28reelnew2", "tidepooltess", 2, 1900, true),
    ...Array.from({ length: 8 }, (_, i) => reel(`p28reelold${i}`, "reefcity", 20 + i * 4, 1000, false)),
    ...Array.from({ length: 8 }, (_, i) => reel(`p28tideold${i}`, "tidepooltess", 21 + i * 4, 900, false)),
  ];
};

/** The bridge's own copy of the creators and what it found, as the buddy keeps it on this computer. */
function buddyFolder(): string {
  const dir = mkdtempSync(join(tmpdir(), "cobble-p28-buddy-"));
  const now = Date.now();
  const day = new Date(now);
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  writeFileSync(join(dir, "buddy.json"), JSON.stringify({
    creators: CREATORS(now), reels: REELS(now), day: { date, profileChecks: 2, reelStudies: 2, requests: 6 },
    lastRun: { at: now - 2 * HOUR, why: "start", checked: ["reefcity", "tidepooltess"], found: ["p28reelnew1", "p28reelnew2"], requests: 6 },
  }));
  return dir;
}

/** The three videos as saves in this browser (IndexedDB), each with a small drawn picture. Reload Home to see them. */
export async function seedVideos(page: Page): Promise<void> {
  await page.evaluate(async (videos) => {
    const { autoSaveManager } = await import("/src/services/auto-save.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const blank = useProjectStore.getState().project;
    const now = Date.now();
    const draw = (kind: number) => {
      const canvas = document.createElement("canvas");
      canvas.width = 180; canvas.height = 320;
      const pen = canvas.getContext("2d")!;
      pen.fillStyle = ["#a8a092", "#1a1b1f", "#967048"][kind];
      pen.fillRect(0, 0, 180, 320);
      const oval = (x: number, y: number, rx: number, ry: number, colour: string) => { pen.fillStyle = colour; pen.beginPath(); pen.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); pen.fill(); };
      if (kind === 1) { pen.fillStyle = "#46587a"; pen.fillRect(16, 30, 148, 110); ["#5680be", "#5ca080", "#ba8e52"].forEach((colour, i) => { pen.fillStyle = colour; pen.fillRect(16, 170 + i * 34, 148 - i * 26, 24); }); }
      else { oval(90, 240, 76, 90, kind ? "#7a4a3a" : "#3a5c68"); oval(90, 84, 36, 36, "#342620"); oval(90, 98, 31, 37, "#d6a486"); oval(78, 94, 3, 3, "#3c2620"); oval(102, 94, 3, 3, "#3c2620"); oval(90, 112, 9, 4, "#3c2620"); }
      return canvas.toDataURL("image/jpeg", 0.8);
    };
    for (const video of videos) {
      const data = { ...blank, id: video.id, name: video.name, videoPlan: { schemaVersion: 1, plan: { id: `plan-${video.id}`, version: 1, source: "written", updatedAt: now - video.editedAgo, lines: Array.from({ length: video.plan.lines }, (_, i) => ({ id: `l${i}`, role: i === 0 ? "hook" : i === video.plan.lines - 1 ? "end" : "line", text: `Line ${i + 1} of the made-up script.`, layout: "face-close", editedByPerson: false })), brief: { format: { text: video.plan.format, by: "person" }, stage: "script", reached: "script" } }, matches: [], decisions: [], autoChanges: [] } };
      await autoSaveManager.replaceSaves(video.id, video.name, JSON.stringify(data), now - video.editedAgo, { thumbnailUrl: draw(video.picture), ...(video.seconds ? { duration: video.seconds } : {}) }, video.plan);
    }
  }, VIDEOS.map((video) => ({ ...video, plan: { ...video.plan } })));
}

/* ----------------------------------------------------------------------------------------- the stand-in agent -- */

const STORY = "I shipped my app by deleting half of it";
const ANGLES = { cards: [
  { title: "Start with the feature you loved and deleted", why: "It opens on a loss." },
  { title: "Before and after, side by side", why: "The app shows the point." },
  { title: "Read the angry email about it", why: "Someone else says it for you." },
] };
const FORMATS = { cards: [
  { format: "Storytime", hook: "I deleted the feature I loved most.", length: "about 40 s", why: "It is one story with one turn.", source: "common" },
  { format: "Demo", hook: "Watch this app lose half its buttons.", length: "about 30 s", why: "The screen does the talking.", source: "common" },
] };
/** Claude's own little graphic, so the chat shows its preview card first. */
const BAR = `function (t, params, size, kit) { var p = kit.ease(0, 1.5); var w = kit.inner.w * p; return kit.svg(kit.rect(kit.inner.x, kit.inner.y + kit.inner.h / 2, Math.max(1, w), 40 * kit.u, { fill: kit.accent }) + kit.text(kit.inner.x, kit.inner.y + kit.inner.h / 2 - 40 * kit.u, 90 * kit.u, params.words, { anchor: "start", fill: "#FFFFFF" })); }`;
const PLAYBOOK = [
  { match: "think about it slowly$", commands: ["call plan_read {}", "stream Reading your lines before I say anything about them", "sleep 90000"] },
  { match: "slow down the captions$", commands: ["call read_timeline {}", "sleep 90000"] },
  { match: "break something$", commands: ["call read_timeline {}", "fail The agent stopped before it was done."] },
  { match: "make the captions bold$", commands: ["call read_timeline {}", 'call edit_captions {"style":"bold","wordsPerCaption":2}', "say The captions are bold now, two words at a time."] },
  { match: "make a bar that says Fast$", commands: [`call make_clip ${JSON.stringify({ code: BAR, name: "Fast bar", fields: [{ key: "words", label: "Words", type: "text", value: "Fast" }], start: 1, duration: 3 })}`, "say Have a look."] },
  { match: "a big number: 160 downloads$", commands: [`call make_clip ${JSON.stringify({ template: "big-number", start: 5.5, settings: { value: 160, label: "downloads" }, numbersFrom: "You said: 160 downloads" })}`, "say The number is in, over the third line."] },
  { match: "show me formats$", commands: [`call offer_formats ${JSON.stringify(FORMATS)}`, "say Two ways to tell it."] },
  { match: "ask me something$", commands: ['call ask_tiny_question {"question":"How long did it take?","options":["A day","A week","A month"]}', "say One thing I need to know."] },
  { match: "is the hook good\\?$", commands: ["call plan_read {}", "say It says what happened in five words, and it makes me want the reason. Keep it."] },
  { match: STORY, commands: [`call offer_angles ${JSON.stringify(ANGLES)}`, "say Three ways in. Which one is yours?"] },
  { blind: true, match: "The video is", commands: [`say ${JSON.stringify({ about: "Someone built a tool that edits videos.", opening: { keep: true, why: "It says something I didn't know." }, scroll: [{ at: 4, kind: "slow", why: "It sits on one picture for a while." }], unclear: [], payoff: { paid: true, at: 9, why: "It ends on what to do next." } })}`] },
  { blind: true, match: "The maker meant", commands: ['say {"same": false}'] },
];

/** The bridge and the stand-in agent, for the page that is open. `stamp` "old" plays a bridge from before an update. */
async function connect(ctx: Ctx, options: { stamp?: string; buddy?: boolean; agent?: "ready" | "signed-out" | "none" } = {}): Promise<void> {
  const { page, port } = ctx;
  const work = mkdtempSync(join(tmpdir(), "cobble-p28-"));
  mkdirSync(join(work, "work"), { recursive: true });
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify(PLAYBOOK));
  let buddy: Buddy | undefined;
  let instagram;
  if (options.buddy) {
    const standIn = creatorStandIn(FIXTURE_PATH, { handle: "reefcity", name: "Reef City", reels: [] });
    instagram = standIn.service;
    buddy = new Buddy({ dir: buddyFolder(), client: standIn.service.client, pauseMs: 5 });
  }
  ctx.companion = await startCompanion(page, port, { voice: true, ...(options.stamp ? { stamp: options.stamp } : {}), ...(buddy ? { buddy, instagram } : {}) });
  ctx.mcp = ctx.companion.mcp("claude-code");
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: ctx.companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  if (options.agent !== "none") {
    ctx.runs = new AgentRuns({
      relay: ctx.companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"),
      env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook, FAKE_AGENT_RESULT_LAST_SAY: "1", FAKE_AGENT_STREAM_MS: "40", ...(options.agent === "signed-out" ? { FAKE_AGENT_SIGNED_OUT: "1" } : {}) },
    });
  }
  await paired(page);
  await ctx.runs?.check();
}
async function disconnect(ctx: Ctx): Promise<void> {
  await ctx.companion?.close();
  ctx.companion = undefined;
  ctx.mcp = undefined;
  ctx.runs = undefined;
}

const toHome = async (page: Page) => {
  await page.keyboard.press("Escape");
  await go(page, "#/home");
  await see(page, "projects-page");
};
/** The page and the bridge are paired. A page pairs again when another video opens; until then a send does nothing. */
const paired = (page: Page) => expect.poll(() => page.evaluate(async () => (await import("/src/agent-bridge/client.ts" as string)).getBridgeSnapshot().status as string), { timeout: 30_000 }).toBe("paired");
/** Say something in the chat on screen. */
async function say(page: Page, words: string, until: "done" | "running" | "failed" = "done"): Promise<Locator> {
  await expect.poll(() => page.evaluate(async () => Boolean((await import("/src/agent-bridge/agent-panel.ts" as string)).usePanel.getState().running())), { timeout: 30_000 }).toBe(false);
  const cards = id(page, "agent-panel").getByTestId("agent-card");
  const before = await cards.count();
  const box = id(page, "agent-panel").getByTestId("agent-panel-input");
  await box.fill(words);
  await box.press("Enter");
  await expect(cards).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(cards.last()).toHaveAttribute("data-state", until, { timeout: 60_000 });
  return cards.last();
}
/** An empty chat; the one before goes to the earlier chats. */
const newChat = (page: Page) => act(page, ...PANEL, "newChat");
const stopRun = (page: Page) => page.evaluate(async () => {
  const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
  const run = usePanel.getState().running();
  if (run) usePanel.getState().stop(run.id);
});

/** A studied reel, as the inspiration store keeps one. */
const studied = (page: Page) => setStore(page, "/src/stores/inspiration-store.ts", "useInspirationStore", { items: [{
  id: "insp-p28", kind: "video", name: "One coral at a time", note: "", addedAt: 1, status: "ready", notes: [], edited: [], url: "https://www.instagram.com/reel/P28/",
  card: { hook: "bold-claim", hookLine: "Nobody tells you this", lengthSeconds: 12, wordsPerMinute: 190, speechStart: 0.1, broll: 0.4, captions: "Bold white with a shadow, at the bottom, 2 words at a time" },
  source: { platform: "instagram", code: "P28", url: "https://www.instagram.com/reel/P28/", handle: "reefcity", name: "One coral at a time", views: null, likes: 4000, comments: 100, postedAt: null, thumb: "", cutTimes: [1.5, 3, 4.5, 6, 7.5, 9, 10.5] },
  transcript: "Nobody tells you this. The first coral is the hardest one. Here is why it matters. Go slow.",
  breakdown: { hook: "A bold claim, said straight away", format: "Talking head", pace: "A cut every 1.5 s", captions: "Big words, two at a time", roll: "Half the reel is the reef", length: "12 s", payoff: "Lands at 0:09 with the rule.", numbers: "4,000 likes", whyItWorked: "A guess: the list keeps moving." },
}] });

/* ------------------------------------------------------------------------------------------------ the groups -- */

type Named = Omit<Screen, "group">;
const group = (g: Omit<Group, "screens">, screens: Named[]): Group => ({ ...g, screens: screens.map((screen) => ({ ...screen, group: g.id })) });

const home = async (ctx: Ctx) => {
  await ctx.page.goto(`${ctx.base}/?bridgePort=${ctx.port}`);
  await see(ctx.page, "projects-page", 60_000);
};
const step = (name: string) => async ({ page }: Ctx) => {
  await act(page, "/src/stores/profile-store.ts", "useProfileStore", "setStep", name);
  await expect(id(page, "first-run")).toHaveAttribute("data-step", name);
};
const profileMenu = async (page: Page) => {
  if (!(await id(page, "menu-settings").isVisible())) await id(page, "profile-menu").first().click();
  await see(page, "menu-settings");
};
const settings = async (page: Page) => { await profileMenu(page); await id(page, "menu-settings").click(); await see(page, "settings-sheet"); };
const knows = async (page: Page) => { await settings(page); await id(page, "settings-knows").click(); await see(page, "knows-screen"); };

const FIRST_RUN = group({
  id: "first-run", name: "The first run, in a new browser",
  setUp: async (ctx) => {
    await ctx.page.addInitScript(() => { if (window === window.top) { localStorage.setItem("openreel-onboarding-complete", "true"); localStorage.setItem("openreel-mograph-tour-complete", "true"); } });
    await ctx.page.goto(`${ctx.base}/?welcome&bridgePort=${ctx.port}`);
    await see(ctx.page, "first-run", 60_000);
  },
}, [
  { id: "first-run-welcome", name: "First run: Welcome", open: step("welcome") },
  { id: "first-run-about", name: "First run: About you", open: step("about") },
  { id: "first-run-connect", name: "First run: Connect Claude Code (nothing found)", open: async (ctx) => { await step("connect")(ctx); await see(ctx.page, "first-run-setup"); } },
  { id: "first-run-style", name: "First run: Show Cobble your style", open: step("style") },
]);

const FRESH = group({
  id: "fresh", name: "A new person, no bridge running",
  setUp: async (ctx) => { await seedStorage(ctx.page, { profile: false }); await home(ctx); },
  rest: async (ctx) => { await home(ctx); const keep = ctx.page.getByRole("button", { name: "Keep it", exact: true }); if (await keep.count()) await keep.first().click(); await ctx.page.keyboard.press("Escape"); },
}, [
  { id: "home-fresh", name: "Home, nothing in it yet", open: async ({ page }) => { await expect(id(page, "home-agent")).toHaveAttribute("data-state", "not-connected", { timeout: 15_000 }); } },
  { id: "home-fresh-below", name: "Home, nothing in it yet, scrolled down", open: async ({ page }) => { await expect(id(page, "home-agent")).toHaveAttribute("data-state", "not-connected", { timeout: 15_000 }); await scrollEnd(page, "projects-page"); } },
  { id: "knows-empty", name: "What Cobble knows, empty", open: async ({ page }) => { await knows(page); } },
  { id: "settings-fresh", name: "Settings, no numbers yet", open: async ({ page }) => { await settings(page); } },
  { id: "style-empty", name: "Your style, none yet", open: async ({ page }) => { await fire(page, "cobble:style"); await see(page, "style-view"); } },
  { id: "setup-local", name: "Setup, on this computer, nothing connected", open: async ({ page }) => { await fire(page, "cobble:setup"); await see(page, "setup-screen"); } },
  { id: "plan-start-off", name: "Plan, the start, not connected", open: async ({ page }) => { await id(page, "home-plan-video").click(); await see(page, "script-start", 60_000); } },
  { id: "new-video-empty", name: "New video, no clips", open: async ({ page }) => { await go(page, "#/new-video"); await see(page, "new-video-screen"); } },
  { id: "editor-empty", name: "Editor, empty, not connected", open: async ({ page }) => { await openBlank(page); await program(page); } },
  { id: "project-missing", name: "A video that is not saved here", open: async ({ page }) => { await go(page, "#/project/p28-not-here/script"); await expect.poll(async () => (await id(page, "projects-page").count()) === 0 && (await page.locator('a[href="#/home"], button').count()) > 0, { timeout: 20_000 }).toBe(true); await page.waitForTimeout(1200); } },
]);

const scrollEnd = (page: Page, testId: string) => id(page, testId).first().evaluate((el) => {
  // The nearest thing that scrolls: the element, or what it sits in.
  for (let at: Element | null = el; at; at = at.parentElement) if (at.scrollHeight > at.clientHeight + 4 && getComputedStyle(at).overflowY !== "visible") { at.scrollTop = at.scrollHeight; if (at.scrollTop > 0) return; }
  window.scrollTo(0, document.body.scrollHeight);
});
const program = (page: Page) => page.locator('canvas[aria-label^="Program frame"]').first().waitFor({ timeout: 60_000 });

const HOME = group({
  id: "home", name: "Home with videos, an idea and creators",
  setUp: async (ctx) => {
    await seedStorage(ctx.page, { memory: true, idea: true, creators: true, exports: true });
    await home(ctx);
    await seedVideos(ctx.page);
    await home(ctx);
    await connect(ctx, { buddy: true });
    await act(ctx.page, "/src/stores/style-store.ts", "useStyleStore", "create", "Quick and plain");
    await expect(id(ctx.page, "project-card")).toHaveCount(3, { timeout: 30_000 });
    await expect(id(ctx.page, "home-agent")).toHaveAttribute("data-state", "connected", { timeout: 20_000 });
  },
  rest: async ({ page }) => {
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Escape");
    // Setup is a full screen with its own way out (its last button).
    if (await id(page, "setup-screen").isVisible()) await id(page, "setup-screen").getByRole("button").last().click();
    await page.evaluate(() => window.scrollTo(0, 0)); await toHome(page); await id(page, "projects-page").evaluate((el) => { for (let at: Element | null = el; at; at = at.parentElement) at.scrollTop = 0; });
  },
  tearDown: disconnect,
}, [
  { id: "home", name: "Home with 3 videos, an idea and 2 creators", open: async ({ page }) => { await see(page, "cobble-says"); } },
  { id: "home-ideas", name: "Home, the idea and the found reels open", open: async ({ page }) => {
    // Since prompt 28 the creators and what they posted are in What Cobble knows.
    await knows(page);
    await id(page, "knows-tab-creator").click();
    await expect(id(page, "buddy-found")).toBeVisible({ timeout: 15_000 });
  } },
  { id: "home-below", name: "Home, scrolled to the videos", open: async ({ page }) => { await scrollEnd(page, "projects-page"); } },
  { id: "home-delete", name: "Home, deleting a video asked", open: async ({ page }) => { await videoMenu(page, (await id(page, "project-card").nth(1).locator(".cb-home-name").innerText()).trim(), "Delete"); await see(page, "project-delete-confirm"); } },
  { id: "home-menu", name: "Home, the profile menu open", open: async ({ page }) => { await profileMenu(page); } },
  { id: "settings", name: "Settings", open: async ({ page }) => { await settings(page); } },
  { id: "knows", name: "What Cobble knows, 6 lines", open: async ({ page }) => { await knows(page); await expect(id(page, "knows-line").first()).toBeVisible(); } },
  { id: "knows-below", name: "What Cobble knows, scrolled down", open: async ({ page }) => { await knows(page); await id(page, "knows-forget").scrollIntoViewIfNeeded(); } },
  { id: "knows-forget", name: "What Cobble knows, Forget everything asked", open: async ({ page }) => { await knows(page); await id(page, "knows-forget").click(); await see(page, "knows-forget-ask"); await id(page, "knows-forget-ask").scrollIntoViewIfNeeded(); } },
  { id: "style", name: "Your style, one style", open: async ({ page }) => { await fire(page, "cobble:style"); await see(page, "style-view"); } },
  { id: "setup-local-connected", name: "Setup, on this computer, Claude connected", open: async ({ page }) => { await fire(page, "cobble:setup"); await see(page, "setup-screen"); } },
  { id: "home-off", name: "Home with videos, the bridge off", open: async (ctx) => { const keep = ctx.page.getByRole("button", { name: "Keep it" }); if (await keep.count()) await keep.click(); await ctx.page.mouse.move(2, 400); await ctx.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await disconnect(ctx); await expect(id(ctx.page, "home-agent")).toHaveAttribute("data-state", "not-connected", { timeout: 45_000 }); }, timeout: 60_000 },
]);

const OLD_BRIDGE = group({
  id: "old-bridge", name: "Cobble was updated, the bridge was not",
  setUp: async (ctx) => { await seedStorage(ctx.page, { memory: true, idea: true, creators: true }); await home(ctx); await connect(ctx, { stamp: "old", buddy: true }); },
  tearDown: disconnect,
}, [
  { id: "home-restart", name: "Home, the bridge needs a restart", open: async ({ page }) => { await toHome(page); await page.waitForTimeout(1500); } },
  { id: "editor-restart", name: "Editor chat, the bridge needs a restart", open: async ({ page }) => { await toHome(page); await openBlank(page); await program(page); await expect(id(page, "agent-bridge-chip").first()).toHaveAttribute("data-bridge", "paired", { timeout: 30_000 }); await see(page, "agent-restart"); } },
]);

const LINES = [
  { role: "hook", text: "I deleted the feature I loved most.", layout: "face-close", shotNote: "close on my face" },
  { text: "Nobody used it, and [how many?] people asked me why it was there.", layout: "face-close" },
  { text: "So I took out half of the buttons in one afternoon.", layout: "screen-only", shotNote: "the settings page getting shorter" },
  { text: "The app got faster the same day.", layout: "broll-over-voice", shotNote: "graphic: 160 downloads" },
  { role: "end", text: "What would you delete?", layout: "face-close" },
];
/** One tool call, once the page (which pairs again when another video opens) is paired. */
const tool = async (ctx: Ctx, name: string, args: Record<string, unknown>, fine: RegExp): Promise<void> => {
  for (let left = 10; ; left -= 1) {
    const answer = await ctx.mcp!.call(name, args);
    if (fine.test(answer)) return;
    if (!left || !/not paired/.test(answer)) throw new Error(`${name}: ${answer.slice(0, 300)}`);
    await ctx.page.waitForTimeout(500);
  }
};
const newPlan = async (ctx: Ctx) => {
  await toHome(ctx.page);
  await id(ctx.page, "home-plan-video").click();
  await see(ctx.page, "script-start", 60_000);
  await act(ctx.page, ...SCRIPT_VIEW, "set", { view: "chat", tab: "script", dock: "side" });
};
/** The plan with its brief and lines, on the Plan screen. Made once per page. */
const planned = async (ctx: Ctx) => {
  const { page } = ctx;
  if (ctx.ids.plan) {
    if (!(await page.evaluate((pid) => location.hash.includes(pid), ctx.ids.plan)) || !(await id(page, "script-screen").isVisible())) { await go(page, `#/project/${ctx.ids.plan}/script`); await see(page, "script-screen"); }
  } else {
    await newPlan(ctx);
    await tool(ctx, "set_brief", { story: STORY, angle: "Start with the feature I loved and deleted", format: "Storytime", hook: "I deleted the feature I loved most." }, /^Done/);
    await tool(ctx, "plan_set", { lines: LINES }, /^Done/);
    await tool(ctx, "set_brief", { stage: "shots" }, /^Done/);
    await see(page, "script-chat", 30_000);
    await page.evaluate(async () => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); await useProjectStore.getState().renameProject("The feature I deleted"); });
    ctx.ids.plan = await projectId(page);
    await say(page, "is the hook good?");
  }
  await act(page, ...SCRIPT_VIEW, "set", { view: "chat", tab: "script", dock: "side" });
};
const tab = (name: string) => async (ctx: Ctx) => { await planned(ctx); await act(ctx.page, ...SCRIPT_VIEW, "set", { view: "chat", tab: name }); };
const preview = async (ctx: Ctx) => { await planned(ctx); await ctx.page.evaluate(async () => { await (await import("/src/video-plan/preview.ts" as string)).openPreview(); }); await see(ctx.page, "preview-pane"); };

const PLAN = group({
  id: "plan", name: "Plan, with Claude connected",
  setUp: async (ctx) => { await seedStorage(ctx.page, { memory: true, exports: true }); await home(ctx); await seedVideos(ctx.page); await connect(ctx); },
  rest: async ({ page }) => {
    // Escape closes a menu only while the pointer or the keys are in it; a press beside it always does.
    await page.evaluate(() => { for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) document.body.dispatchEvent(new MouseEvent(type, { bubbles: true })); });
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await setStore(page, "/src/video-plan/preview-ui.ts", "usePreviewUi", { reading: false });
    await stopRun(page);
    const box = id(page, "agent-panel-input").first();
    if (await box.isVisible() && await box.isEnabled()) await box.fill("", { timeout: 2000 }).catch(() => undefined);
  },
  tearDown: disconnect,
}, [
  { id: "plan-start", name: "Plan, the start", open: async (ctx) => { await newPlan(ctx); await page500(ctx.page); } },
  { id: "plan-start-plus", name: "Plan, the start, the + menu open", open: async (ctx) => { await newPlan(ctx); await id(ctx.page, "plan-box-plus").first().click(); await see(ctx.page, "plan-box-menu"); } },
  { id: "plan-start-style", name: "Plan, the start, the style menu open", open: async (ctx) => { await newPlan(ctx); await id(ctx.page, "style-pill").first().click(); await see(ctx.page, "style-pill-menu"); } },
  { id: "plan-start-model", name: "Plan, the start, the model menu open", open: async (ctx) => { await newPlan(ctx); await id(ctx.page, "model-pill").first().click(); await see(ctx.page, "model-pill-menu"); } },
  { id: "plan-angles", name: "Plan, three angles offered", open: async (ctx) => {
    await newPlan(ctx);
    await paired(ctx.page);
    await id(ctx.page, "script-start-input").fill(STORY);
    await id(ctx.page, "script-start-send").click();
    await see(ctx.page, "angle-offer", 60_000);
    await expect(id(ctx.page, "agent-card").last()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
  }, timeout: 120_000 },
  { id: "plan-formats", name: "Plan, formats and hooks offered", open: async (ctx) => {
    await newPlan(ctx);
    await tool(ctx, "set_brief", { story: STORY, angle: "Start with the feature I loved and deleted" }, /^Done/);
    await see(ctx.page, "script-chat", 30_000);
    await say(ctx.page, "show me formats");
    await see(ctx.page, "format-offer");
  }, timeout: 120_000 },
  { id: "plan-script", name: "Plan, the chat and the script", open: tab("script"), timeout: 120_000 },
  { id: "plan-shots", name: "Plan, the shot list", open: async (ctx) => { await tab("shots")(ctx); await see(ctx.page, "shot-checklist"); } },
  { id: "plan-inspiration-empty", name: "Plan, Inspiration, empty", open: async (ctx) => { await setStore(ctx.page, "/src/stores/inspiration-store.ts", "useInspirationStore", { items: [] }); await tab("inspiration")(ctx); } },
  { id: "plan-inspiration", name: "Plan, Inspiration, one studied reel", open: async (ctx) => { await studied(ctx.page); await tab("inspiration")(ctx); await see(ctx.page, "studied-reel"); } },
  { id: "plan-view", name: "Plan, a view (storyboard)", open: async (ctx) => {
    await planned(ctx);
    if (!ctx.ids.canvas) ctx.ids.canvas = await ctx.page.evaluate(async () => { const { createCanvas } = await import("/src/video-plan/canvas/canvas-store.ts" as string); const made = createCanvas({ title: "Storyboard", template: "storyboard" }); if ("error" in made) throw new Error(made.error); return made.canvas.id as string; });
    await act(ctx.page, ...SCRIPT_VIEW, "set", { view: "chat", tab: "canvas", canvasId: ctx.ids.canvas });
    await see(ctx.page, "canvas-pane");
    await ctx.page.waitForTimeout(1500);
  } },
  { id: "plan-preview", name: "Plan, see it as a video, nothing read", open: preview },
  { id: "plan-preview-read-it-out", name: "Plan, Read it out", open: async (ctx) => { await preview(ctx); await setStore(ctx.page, "/src/video-plan/preview-ui.ts", "usePreviewUi", { reading: true }); await see(ctx.page, "preview-read"); await id(ctx.page, "preview-read").scrollIntoViewIfNeeded(); } },
  { id: "plan-preview-read", name: "Plan, see it as a video, two lines read", open: async (ctx) => {
    await preview(ctx);
    await ctx.page.evaluate(async () => {
      const { saveRadioLine } = await import("/src/video-plan/preview.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const lines = useProjectStore.getState().project.videoPlan.plan.lines as Array<{ id: string }>;
      // A quiet tone as the recording: only its length matters here.
      const rate = 16_000;
      for (const [i, seconds] of [2.4, 3.8].entries()) {
        const n = Math.round(rate * seconds);
        const wav = new DataView(new ArrayBuffer(44 + n * 2));
        const put = (at: number, word: string) => [...word].forEach((c, k) => wav.setUint8(at + k, c.charCodeAt(0)));
        put(0, "RIFF"); wav.setUint32(4, 36 + n * 2, true); put(8, "WAVEfmt "); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
        wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); put(36, "data"); wav.setUint32(40, n * 2, true);
        for (let k = 0; k < n; k += 1) wav.setInt16(44 + k * 2, Math.sin(k / 12) * 2000, true);
        await saveRadioLine({ lineId: lines[i].id, audio: new Blob([wav.buffer], { type: "audio/wav" }), seconds, by: "person" });
      }
    });
    await expect(id(ctx.page, "preview-length")).toHaveAttribute("data-spoken", "2", { timeout: 15_000 });
  } },
  { id: "plan-compare-reel", name: "Plan, compared with a studied reel", open: async (ctx) => {
    await studied(ctx.page);
    await preview(ctx);
    await ctx.page.evaluate(async () => { (await import("/src/video-plan/pacing.ts" as string)).openCompare("insp-p28"); });
    await see(ctx.page, "preview-reel");
  } },
  { id: "plan-compare-proposals", name: "Plan, Match its pacing, changes offered", open: async (ctx) => {
    await studied(ctx.page);
    await preview(ctx);
    await ctx.page.evaluate(async () => { const pacing = await import("/src/video-plan/pacing.ts" as string); pacing.openCompare("insp-p28"); await pacing.proposePacing("insp-p28"); });
    await see(ctx.page, "preview-proposals");
    await id(ctx.page, "preview-proposals").scrollIntoViewIfNeeded();
  } },
  { id: "plan-views", name: "Plan, the list of views to make", open: async (ctx) => { await planned(ctx); await id(ctx.page, "plan-box-plus").first().click(); await id(ctx.page, "plan-box-make-view").click(); await see(ctx.page, "plan-box-view"); } },
  { id: "plan-at", name: "Plan, the @ menu open", open: async (ctx) => { await planned(ctx); await id(ctx.page, "agent-panel-input").click(); await ctx.page.keyboard.type("@"); await see(ctx.page, "at-menu"); } },
  { id: "plan-doc", name: "Plan, the Doc view", open: async (ctx) => { await planned(ctx); await act(ctx.page, ...SCRIPT_VIEW, "set", { view: "doc", tab: "script" }); await see(ctx.page, "script-page"); } },
  { id: "plan-ask", name: "Plan, the Doc view, Ask Cobble open", open: async (ctx) => { await planned(ctx); await act(ctx.page, ...SCRIPT_VIEW, "set", { view: "doc", tab: "script" }); await see(ctx.page, "script-page"); await id(ctx.page, "script-text").first().click(); await ctx.page.keyboard.press("Meta+k"); await see(ctx.page, "ask-box"); } },
  { id: "plan-sidebar", name: "Plan, the videos sidebar open", open: async (ctx) => { await planned(ctx); await act(ctx.page, ...SCRIPT_VIEW, "setSidebar", true); await see(ctx.page, "script-sidebar"); } },
  { id: "plan-your-style", name: "Plan, Your style (script rules)", open: async (ctx) => { await planned(ctx); await act(ctx.page, ...SCRIPT_VIEW, "setSidebar", true); await profileMenu(ctx.page); await id(ctx.page, "menu-style").click(); await see(ctx.page, "your-style"); } },
  { id: "plan-question", name: "Plan, the script with a tiny question", open: async (ctx) => {
    await closeSidebar(ctx.page);
    await planned(ctx);
    if (!(await id(ctx.page, "tiny-question").isVisible())) await say(ctx.page, "ask me something");
    await see(ctx.page, "tiny-question");
  }, timeout: 120_000 },
  { id: "plan-working", name: "Plan, Claude working", open: async (ctx) => { await planned(ctx); await say(ctx.page, "think about it slowly", "running"); await ctx.page.waitForTimeout(2500); }, timeout: 120_000 },
  // Last on this page: its question stays open until the page is left.
  { id: "plan-ready-ask", name: "Plan, Ready to edit asks about filming", open: async (ctx) => { await closeSidebar(ctx.page); await planned(ctx); await id(ctx.page, "script-ready-edit").click(); await see(ctx.page, "script-ready-ask"); } },
  { id: "film", name: "Film, the shot checklist", open: async (ctx) => { await planned(ctx); await go(ctx.page, `#/project/${ctx.ids.plan}/film`); await see(ctx.page, "film-screen"); } },
  { id: "plan-off", name: "Plan, the bridge off", open: async (ctx) => { await planned(ctx); await disconnect(ctx); await expect.poll(() => ctx.page.evaluate(async () => (await import("/src/agent-bridge/client.ts" as string)).getBridgeSnapshot().status as string), { timeout: 45_000 }).not.toBe("paired"); await ctx.page.waitForTimeout(1500); }, timeout: 80_000 },
]);
const page500 = (page: Page) => page.waitForTimeout(500);
const closeSidebar = (page: Page) => act(page, ...SCRIPT_VIEW, "setSidebar", false);

const PASTED = `Hook: Nobody tells you how long editing takes. (face close)
Line 1: I timed my last video at six hours. (me on top, screen below)
Line 2: So I built a tool that does the boring part. (screen only)
Line 3: It matches every clip to the script. (B-roll over my voice)
End: Follow along for part two. (face)`;
/**
 * The words of the talking clip, given instead of heard: the browser's own speech model would be downloaded first, and
 * this walk reaches no network. Every clip with sound here is a copy of the drawn talking clip.
 */
const heard = (page: Page, words: Shoot["words"]) => page.evaluate(async (list) => {
  const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  type Media = { id: string; name: string };
  const store = getSourceTranscriptStore();
  const listen = async (media: Media) => {
    const entry = media.name === "talking.mp4" ? { status: "ready", mediaHash: "test", transcript: { words: list } } : { status: "none", mediaHash: "test" };
    store.setState((state: { entries: Record<string, unknown> }) => ({ entries: { ...state.entries, [media.id]: entry } }));
    return entry;
  };
  store.setState({ transcribe: listen, refresh: listen, refreshAll: async (items: Media[]) => { for (const item of items) await listen(item); } });
  for (const item of useProjectStore.getState().project.mediaLibrary.items) await listen(item);
}, words);
/** Where the cut has got to, as the builder reports it. */
const cutting = (patch: Record<string, unknown>) => async (ctx: Ctx) => {
  const { page } = ctx;
  await page.evaluate(async ([pid, state]) => {
    const { useCutBuild } = await import("/src/video-plan/plan-build-apply.ts" as string);
    useCutBuild.getState().set({ projectId: pid, lineCount: 6, lineIndex: 2, startedAt: Date.now() - 9_000, ...(state as object) });
  }, [ctx.ids.project, patch] as const);
  await go(page, `#/project/${ctx.ids.project}/cut`);
  await see(page, "cut-screen");
};

const CHECK = group({
  id: "check", name: "New video, Check the plan, Making the cut",
  setUp: async (ctx) => {
    await seedStorage(ctx.page, {});
    ctx.ids.project = await openShoot(ctx.page, ctx.shoot(), `${ctx.base}/?bridgePort=${ctx.port}`);
    await heard(ctx.page, ctx.shoot().words);
    await ctx.page.evaluate(async () => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); await useProjectStore.getState().renameProject("Six hours of editing"); await useProjectStore.getState().forceSave(); });
  },
  rest: async ({ page }) => { await page.keyboard.press("Escape"); },
}, [
  { id: "check-plan", name: "Check the plan", open: async ({ page, ids }) => { await go(page, `#/project/${ids.project}/plan`); await see(page, "plan-table"); } },
  { id: "check-plan-picker", name: "Check the plan, the clip picker", open: async ({ page, ids }) => { await go(page, `#/project/${ids.project}/plan`); await see(page, "plan-table"); await id(page, "plan-choose").or(id(page, "plan-picture-pick")).first().click(); await see(page, "clip-picker"); } },
  { id: "cut-running", name: "Making the cut, working", open: cutting({ stage: "layouts" }) },
  { id: "cut-failed", name: "Making the cut, it did not work", open: cutting({ stage: "failed", error: "The file talking.mp4 could not be read." }) },
  { id: "cut-question", name: "Making the cut, a question", open: async (ctx) => { await cutForReal(ctx); await see(ctx.page, "cut-question"); }, timeout: 120_000 },
  { id: "cut-done", name: "Making the cut, finished", open: async (ctx) => {
    await cutForReal(ctx);
    await ctx.page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { answerDecision } = await import("/src/video-plan/plan-build-apply.ts" as string);
      for (const decision of useProjectStore.getState().project.videoPlan.decisions) if (decision.answeredBy === "default") await answerDecision(decision.id, decision.options.find((o: { recommended?: boolean }) => o.recommended).id);
    });
    await see(ctx.page, "cut-open");
  }, timeout: 120_000 },
  { id: "cut-again", name: "Making the cut, already cut", open: async (ctx) => { await cutForReal(ctx); await act(ctx.page, ...CUT, "clear", ctx.ids.project); await go(ctx.page, `#/project/${ctx.ids.project}/film`); await see(ctx.page, "film-screen"); await go(ctx.page, `#/project/${ctx.ids.project}/cut`); await see(ctx.page, "cut-again"); }, timeout: 120_000 },
  { id: "new-video", name: "New video, clips and a pasted plan", open: async (ctx) => {
    const { page } = ctx;
    await go(page, "#/new-video");
    await see(page, "new-video-screen");
    await id(page, "nv-files").setInputFiles([ctx.shoot().talking, ctx.shoot().screen, ctx.shoot().broll]);
    await expect(id(page, "nv-clip")).toHaveCount(3, { timeout: 60_000 });
    await id(page, "nv-paste").fill(PASTED);
    await see(page, "nv-parse", 15_000);
    await expect(id(page, "nv-continue")).toBeEnabled({ timeout: 30_000 });
    await page.waitForTimeout(1500);
  }, timeout: 120_000 },
  { id: "new-video-none", name: "New video, no plan", open: async ({ page }) => { if (!(await id(page, "new-video-screen").isVisible())) await go(page, "#/new-video"); await see(page, "new-video-screen"); await id(page, "nv-paste").fill(""); await page500(page); } },
]);
/** The screen builds the cut itself, from the shoot's plan (whose second line leaves a question). Once per page. */
const cutForReal = async (ctx: Ctx) => {
  const { page, ids } = ctx;
  if (!ids.cut) {
    await go(page, `#/project/${ids.project}/film`);
    await see(page, "film-screen");
    await setPlan(page, ctx.shoot());
    await act(page, ...CUT, "clear", ids.project);
  }
  await go(page, `#/project/${ids.project}/cut`);
  await expect(id(page, "cut-question").or(id(page, "cut-done")).first()).toBeVisible({ timeout: 90_000 });
  ids.cut = "1";
};

/* ------------------------------------------------------------------------------------------------- the editor -- */

const openEditorWithCut = async (ctx: Ctx, connected: boolean) => {
  ctx.ids.project = await openShoot(ctx.page, ctx.shoot(), `${ctx.base}/?bridgePort=${ctx.port}`);
  await heard(ctx.page, ctx.shoot().words);
  await buildCut(ctx.page);
  await ctx.page.evaluate(async () => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); await useProjectStore.getState().renameProject("Six hours of editing"); await useProjectStore.getState().forceSave(); });
  await seekTo(ctx.page, 1);
  if (connected) await connect(ctx);
};
const seekTo = (page: Page, at: number) => page.evaluate(async (time) => { (await import("/src/stores/timeline-store.ts" as string)).useTimelineStore.getState().seekTo(time); }, at);
const editorRest = async (ctx: Ctx) => {
  const { page } = ctx;
  await stopRun(page);
  for (let i = 0; i < 2; i += 1) await page.keyboard.press("Escape");
  await act(page, ...UI, "closeModal");
  await act(page, ...UI, "clearSelection");
  await act(page, ...WORKSPACE, "setSection", "media");
  await page.evaluate(async () => {
    for (const [path, store] of [["/src/components/video-plan/check/BesideLast.tsx", "useBeside"], ["/src/services/project-lock.ts", "useProjectLockStore"]]) {
      try { const loaded = await import(path as string); if (store === "useProjectLockStore") loaded[store].setState({ path: null, readOnly: false, holder: null }); else loaded[store]?.getState().hide?.(); } catch { /* not in this build */ }
    }
  });
  if ((await page.evaluate(() => location.hash)) !== "#/editor") { await go(page, "#/editor"); }
  await program(page);
};
const clipId = (page: Page, kind: "clip" | "subtitle" | "overlay" | "text") => page.evaluate(async (which) => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const project = useProjectStore.getState().project;
  if (which === "subtitle") return { type: "subtitle", id: project.timeline.subtitles[0].id };
  if (which === "overlay") return { type: "motion-instance", id: project.codeOverlays.at(-1).id };
  const track = project.timeline.tracks.find((t: { clips: Array<{ metadata?: { planPart?: string } }> }) => t.clips.some((c) => c.metadata?.planPart === "speech"));
  return { type: "clip", id: track.clips[0].id, trackId: track.id };
}, kind);
const select = async (page: Page, kind: "clip" | "subtitle" | "overlay") => act(page, ...UI, "select", await clipId(page, kind));
const lens = (name: string) => async (ctx: Ctx) => { await fire(ctx.page, "cobble:plan-check", { lens: name }); await see(ctx.page, "plan-check-panel"); await ctx.page.waitForTimeout(800); };
const section = (name: string, seen?: string) => async (ctx: Ctx) => { await act(ctx.page, ...WORKSPACE, "setSection", name); if (seen) await see(ctx.page, seen); else await ctx.page.waitForTimeout(800); };
/** Run the three measured checks and the blind first watch, once. */
const reviewed = async (ctx: Ctx) => {
  await fire(ctx.page, "cobble:plan-check", { lens: "sound" });
  await see(ctx.page, "plan-check-panel");
  if (ctx.ids.reviewed) return;
  await id(ctx.page, "review-run-all").click();
  await see(ctx.page, "review-stop");
  await expect(id(ctx.page, "review-stop")).toHaveCount(0, { timeout: 180_000 });
  ctx.ids.reviewed = "1";
};

const EDITOR = group({
  id: "editor", name: "The editor with a cut and Claude connected",
  setUp: async (ctx) => { await seedStorage(ctx.page, { memory: true }); await openEditorWithCut(ctx, true); await studied(ctx.page); },
  rest: async (ctx) => { await cliState(ctx.page, "ready"); await editorRest(ctx); },
  tearDown: disconnect,
}, [
  { id: "editor", name: "Editor, a cut and an empty chat", open: async ({ page }) => { await see(page, "agent-panel-empty"); } },
  { id: "editor-media-lines", name: "Editor, Media, Lines", open: async ({ page }) => { await id(page, "media-lines").click(); await see(page, "take-line"); } },
  { id: "editor-media-all", name: "Editor, Media, All", open: async ({ page }) => { await id(page, "media-all").click(); await page500(page); } },
  { id: "editor-clip", name: "Editor, a clip selected", open: async ({ page }) => { await select(page, "clip"); await see(page, "cobble-clip-inspector"); } },
  { id: "editor-caption", name: "Editor, a caption selected", open: async ({ page }) => { await select(page, "subtitle"); await see(page, "cobble-caption-inspector"); } },
  { id: "editor-overlay", name: "Editor, a text overlay selected", open: async (ctx) => {
    if (!ctx.ids.overlay) { await tool(ctx, "place_overlay_template", { template: "counting-number", start: 3, duration: 2, params: { to: 160 } }, /^Done/); ctx.ids.overlay = "1"; }
    await select(ctx.page, "overlay"); await see(ctx.page, "cobble-overlay-inspector");
  } },
  { id: "editor-plan-tab", name: "Editor, the Plan tab", open: async ({ page }) => { await id(page, "media-plan").click(); await see(page, "plan-tab"); } },
  { id: "editor-versions-menu", name: "Editor, the version menu open", open: async ({ page }) => { await id(page, "version-picker").first().click(); await expect(id(page, "version-picker-item").or(id(page, "open-variations")).first()).toBeVisible(); } },
  { id: "editor-nav", name: "Editor, the videos sidebar open", open: async ({ page }) => { if (!(await id(page, "projects-nav").isVisible())) await fire(page, "cobble:toggle-nav"); await see(page, "projects-nav"); } },
  { id: "editor-versions", name: "Editor, saved versions", open: async (ctx) => { if (await id(ctx.page, "projects-nav").isVisible()) await fire(ctx.page, "cobble:toggle-nav"); await section("versions", "versions-panel")(ctx); } },
  { id: "editor-markers", name: "Editor, markers", open: section("markers", "markers-panel") },
  { id: "editor-ratio", name: "Editor, the frame size menu open", open: async ({ page }) => { await id(page, "canvas-ratio-menu").first().click(); await see(page, "canvas-ratio-popover"); } },
  { id: "check-cut-plan", name: "Check the cut, Plan, before a check", open: lens("plan") },
  { id: "check-cut-plan-done", name: "Check the cut, Plan, checked", open: async (ctx) => { await reviewed(ctx); await lens("plan")(ctx); }, timeout: 240_000 },
  { id: "check-cut-inspiration", name: "Check the cut, Inspiration, checked", open: async (ctx) => { await reviewed(ctx); await lens("inspiration")(ctx); }, timeout: 240_000 },
  { id: "check-cut-viewer", name: "Check the cut, First-time viewer, checked", open: async (ctx) => { await reviewed(ctx); await lens("viewer")(ctx); }, timeout: 240_000 },
  { id: "check-cut-sound", name: "Check the cut, Sound, checked", open: async (ctx) => { await reviewed(ctx); await lens("sound")(ctx); }, timeout: 240_000 },
  { id: "editor-chat-running", name: "Editor chat, a run working", open: async ({ page }) => { await newChat(page); await say(page, "slow down the captions", "running"); await page.waitForTimeout(2500); } },
  { id: "editor-chat-stopped", name: "Editor chat, a run stopped", open: async ({ page }) => { await newChat(page); await say(page, "slow down the captions", "running"); await page.waitForTimeout(800); await id(page, "agent-panel").getByTestId("agent-panel-stop").click(); await expect(id(page, "agent-card").last()).toHaveAttribute("data-state", "stopped", { timeout: 20_000 }); } },
  { id: "editor-chat-failed", name: "Editor chat, a run failed", open: async ({ page }) => { await newChat(page); await say(page, "break something", "failed"); } },
  { id: "editor-chat-done", name: "Editor chat, a run finished", open: async ({ page }) => { await newChat(page); await say(page, "make the captions bold"); await page500(page); } },
  { id: "editor-made-preview", name: "Editor chat, a made clip to look at", open: async ({ page }) => { await newChat(page); await say(page, "make a bar that says Fast"); await see(page, "made-preview-card"); await id(page, "made-preview-card").last().scrollIntoViewIfNeeded(); await page.waitForTimeout(1500); } },
  { id: "editor-made", name: "Editor, a made clip selected", open: async (ctx) => {
    if (!ctx.ids.made) { await newChat(ctx.page); await say(ctx.page, "a big number: 160 downloads"); ctx.ids.made = "1"; }
    await select(ctx.page, "overlay"); await see(ctx.page, "made-inspector"); await seekTo(ctx.page, 6.6); await page500(ctx.page);
  } },
  { id: "editor-chat-history", name: "Editor chat, earlier chats open", open: async ({ page }) => { await id(page, "chat-history").first().click(); await page500(page); } },
  { id: "editor-find", name: "Editor, search", open: async ({ page }) => { await act(page, ...UI, "openModal", "search"); await expect(page.getByRole("dialog").first()).toBeVisible(); } },
  { id: "editor-shortcuts", name: "Editor, keyboard shortcuts", open: async ({ page }) => { await page.evaluate(async () => { (await import("/src/services/keyboard-shortcuts.ts" as string)).keyboardShortcuts.runCommand("view.showShortcuts"); }); await expect(page.getByRole("dialog").first()).toBeVisible(); } },
  { id: "editor-about", name: "Editor, About", open: async ({ page }) => { await page.getByRole("menuitem", { name: "Help" }).click(); await page.getByRole("menuitem", { name: /^About/ }).click(); await see(page, "about-dialog"); } },
  { id: "editor-settings", name: "Editor, settings", open: async ({ page }) => { await act(page, "/src/stores/settings-store.ts", "useSettingsStore", "openSettings"); await page.waitForTimeout(1200); } },
  { id: "editor-locked", name: "Editor, open in another window", open: async ({ page }) => { await setStore(page, "/src/services/project-lock.ts", "useProjectLockStore", { path: "/Movies/Six hours of editing.cobble", readOnly: true, holder: { host: "studio-mac", user: "Sam", pid: 4242, at: Date.now() } }); await see(page, "project-lock-banner"); } },
  { id: "editor-inspiration", name: "Inspiration, one studied reel", open: async ({ page }) => { await fire(page, "cobble:inspiration"); await see(page, "inspiration-view"); } },
  { id: "editor-style", name: "Your style, from the editor", open: async ({ page }) => { await fire(page, "cobble:style"); await see(page, "style-view"); } },
  { id: "trials-new", name: "Trials, a new set", open: async ({ page }) => { await fire(page, "cobble:trial-reels"); await see(page, "trial-reels-view"); } },
  { id: "trials", name: "Trials, a set of three hooks", open: async (ctx) => {
    if (!ctx.ids.trials) { await tool(ctx, "create_trial_set", { name: "Hook test", variables: [{ variable: "hook", options: [{ label: "Question" }, { label: "Bold claim" }, { label: "Story" }] }] }, /^(Done|Made|Created)/); ctx.ids.trials = "1"; }
    await fire(ctx.page, "cobble:trial-reels"); await see(ctx.page, "trial-card"); await ctx.page.waitForTimeout(3000);
  }, timeout: 90_000 },
  { id: "editor-chat-signed-out", name: "Editor chat, Claude signed out", open: async ({ page }) => { await cliState(page, "signed-out"); await see(page, "agent-panel-fix"); } },
  { id: "editor-chat-not-installed", name: "Editor chat, Claude not installed", open: async ({ page }) => { await cliState(page, "missing"); await see(page, "agent-panel-fix"); } },
  { id: "variations", name: "Variations, three cuts", open: async (ctx) => {
    if (!ctx.ids.variations) {
      await tool(ctx, "create_variations", { variations: [{ name: "Tighter", spec: "shorter pauses" }, { name: "Short opening", spec: "a shorter opening" }] }, /^Done/);
      ctx.ids.variations = "1";
    }
    await fire(ctx.page, "cobble:variations"); await see(ctx.page, "variations-view"); await ctx.page.waitForTimeout(4000);
  }, timeout: 90_000 },
]);
/* ------------------------------------------------------------------------------------------- export and done -- */

/** An export finished: the file, and the video's journey, as the exporter leaves them. */
const exported = async (ctx: Ctx) => {
  await ctx.page.evaluate(async (pid) => {
    const { noteExport } = await import("/src/services/journey.ts" as string);
    const { exportProjectMp4 } = await import("/src/agent-bridge/export-mp4.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const w = window as unknown as { __p28File?: Blob };
    if (!w.__p28File) { const made = await exportProjectMp4(useProjectStore.getState().project); w.__p28File = made instanceof Blob ? made : (made.blob as Blob); }
    window.dispatchEvent(new CustomEvent("cobble:exported-file", { detail: { blob: w.__p28File, name: "Six hours of editing.mp4" } }));
    noteExport(pid, { at: Date.now(), file: "Six hours of editing.mp4", delivery: "download", seconds: useProjectStore.getState().project.timeline.duration });
  }, ctx.ids.project);
};

const DONE = group({
  id: "done", name: "Export and Done",
  setUp: async (ctx) => { await seedStorage(ctx.page, {}); await openEditorWithCut(ctx, false); },
  rest: async ({ page }) => {
    await page.keyboard.press("Escape");
    await act(page, ...UI, "closeModal");
    // The export of "export-running" finishes and leaves for the Done screen by itself.
    await expect.poll(() => page.evaluate(async () => (await import("/src/stores/ui-store.ts" as string)).useUIStore.getState().exportState.isExporting), { timeout: 60_000 }).toBe(false);
  },
}, [
  { id: "export", name: "Export, the dialog", open: async ({ page }) => { await go(page, "#/editor"); await program(page); await act(page, ...UI, "openModal", "export"); await expect(page.getByRole("dialog").first()).toBeVisible(); await page.waitForTimeout(1500); } },
  { id: "export-below", name: "Export, the dialog, scrolled down", open: async ({ page }) => { await go(page, "#/editor"); await program(page); await act(page, ...UI, "openModal", "export"); await expect(page.getByRole("dialog").first()).toBeVisible(); await page500(page); await page.getByRole("dialog").first().evaluate((el) => { for (const part of [el, ...el.querySelectorAll("*")]) if (part.scrollHeight > part.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(part).overflowY)) part.scrollTop = part.scrollHeight; }); } },
  { id: "export-running", name: "Export, running", open: async ({ page }) => {
    await go(page, "#/editor"); await program(page);
    await act(page, ...UI, "openModal", "export");
    const dialog = page.getByRole("dialog").first();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Export Video" }).click();
    await expect.poll(() => page.evaluate(async () => { const s = (await import("/src/stores/ui-store.ts" as string)).useUIStore.getState().exportState; return s.isExporting && s.progress > 1; }), { timeout: 30_000, intervals: [50] }).toBe(true);
  }, timeout: 60_000 },
  { id: "done-first", name: "Done, the first video", open: async (ctx) => { await exported(ctx); await go(ctx.page, `#/project/${ctx.ids.project}/done`); await see(ctx.page, "done-ask"); }, timeout: 180_000 },
  { id: "done-second", name: "Done, a later video", open: async (ctx) => {
    await ctx.page.evaluate((video) => {
      const now = Date.now();
      const kept = JSON.parse(localStorage.getItem("cobble-journey") ?? "{}");
      kept[video.id] = { start: "plan", newVideoAt: now - 7 * 86_400_000, exports: [{ at: now - 7 * 86_400_000, file: `${video.name}.mp4`, delivery: "download", seconds: video.seconds }] };
      localStorage.setItem("cobble-journey", JSON.stringify(kept));
    }, { id: VIDEOS[0].id, name: VIDEOS[0].name, seconds: VIDEOS[0].seconds });
    await seedVideos(ctx.page);
    await exported(ctx);
    await go(ctx.page, "#/home"); await see(ctx.page, "projects-page");
    await go(ctx.page, `#/project/${ctx.ids.project}/done`); await see(ctx.page, "done-vs-last");
  }, timeout: 180_000 },
  { id: "beside-last", name: "This cut beside your last video", open: async (ctx) => {
    await exported(ctx);
    await go(ctx.page, "#/editor"); await program(ctx.page);
    await ctx.page.evaluate(async (video) => {
      const { keepLastVideo } = await import("/src/services/last-video.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      await keepLastVideo({ ...useProjectStore.getState().project, id: video.id, name: video.name }, (window as unknown as { __p28File: Blob }).__p28File);
      (await import("/src/components/video-plan/check/BesideLast.tsx" as string)).useBeside.getState().show();
    }, { id: VIDEOS[0].id, name: VIDEOS[0].name });
    await see(ctx.page, "beside-last", 30_000);
    await ctx.page.waitForTimeout(2000);
  }, timeout: 180_000 },
]);

/* ----------------------------------------------------------------------------------- setup on a real address -- */

const HOSTED = group({
  id: "hosted", name: "Setup, on a real web address",
  setUp: async (ctx) => {
    // *.localhost is this computer, and to Cobble it is a web address like any other.
    ctx.base = ctx.base.replace("//localhost", "//cobble.localhost");
    await seedStorage(ctx.page, {});
    // A headless Chrome answers "denied" for reaching this computer; a person's asks them. `__p28Loopback` is their answer.
    await ctx.page.addInitScript(() => {
      const ask = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (async (what: { name: string }) => (what.name === "loopback-network" ? { state: (window as unknown as { __p28Loopback?: string }).__p28Loopback ?? "granted" } : ask(what as PermissionDescriptor))) as typeof navigator.permissions.query;
    });
    await ctx.page.goto(`${ctx.base}/?bridgePort=${ctx.port}`);
    await see(ctx.page, "projects-page", 60_000);
  },
  rest: async ({ page }) => { await fire(page, "cobble:setup"); await see(page, "hosted-setup"); },
  tearDown: disconnect,
}, [
  { id: "setup-waiting", name: "Setup, waiting for the bridge", open: async ({ page }) => { await expect(id(page, "hosted-status")).toHaveAttribute("data-step", "waiting"); } },
  { id: "setup-not-found", name: "Setup, Connect pressed, no bridge found", open: async ({ page }) => { await id(page, "hosted-step-run").getByRole("button").first().click(); await id(page, "hosted-connect").click(); await page.waitForTimeout(2500); await id(page, "hosted-status").scrollIntoViewIfNeeded(); } },
  { id: "setup-blocked", name: "Setup, Chrome blocks this site from the computer", open: async ({ page }) => { await page.evaluate(() => { (window as unknown as { __p28Loopback?: string }).__p28Loopback = "denied"; }); await id(page, "hosted-step-run").getByRole("button").first().click(); await id(page, "hosted-connect").click(); await expect(id(page, "hosted-status")).toHaveAttribute("data-permission", "denied"); await id(page, "hosted-status").scrollIntoViewIfNeeded(); } },
  { id: "setup-looking", name: "Setup, bridge running, looking for Claude Code", open: async (ctx) => { await connect(ctx, { agent: "none" }); await cliState(ctx.page, "checking"); await expect(id(ctx.page, "hosted-status")).toHaveAttribute("data-step", "looking"); } },
  { id: "setup-not-installed", name: "Setup, Claude Code not installed", open: async (ctx) => { if (!ctx.companion) await connect(ctx, { agent: "none" }); await cliState(ctx.page, "missing"); await expect(id(ctx.page, "hosted-status")).toHaveAttribute("data-step", "missing"); } },
  { id: "setup-signed-out", name: "Setup, Claude Code signed out", open: async (ctx) => { if (!ctx.companion) await connect(ctx, { agent: "none" }); await cliState(ctx.page, "signed-out"); await expect(id(ctx.page, "hosted-status")).toHaveAttribute("data-step", "signed-out"); } },
  { id: "setup-connected", name: "Setup, connected", open: async (ctx) => { if (!ctx.companion) await connect(ctx, { agent: "none" }); await cliState(ctx.page, "ready"); await expect(id(ctx.page, "hosted-setup")).toHaveAttribute("data-done", "true"); } },
  { id: "setup-outdated", name: "Setup, the bridge is out of date", open: async (ctx) => { await disconnect(ctx); await ctx.page.reload(); await see(ctx.page, "projects-page", 60_000); await connect(ctx, { stamp: "old", agent: "none" }); await fire(ctx.page, "cobble:setup"); await expect(id(ctx.page, "hosted-status")).toHaveAttribute("data-step", "outdated", { timeout: 15_000 }); }, timeout: 90_000 },
]);
const cliState = (page: Page, state: string) => setStore(page, ...PANEL, { cli: { type: "agent-cli", state, kind: "claude", name: "Claude Code" } });

const mark = async (page: Page, name: string, timeout = 60_000) => { await expect(page.locator(`[data-testid="tour-mark"][data-mark="${name}"]`)).toBeVisible({ timeout }); };
const SAMPLE = group({
  id: "sample", name: "The sample shoot and its tour",
  setUp: async (ctx) => { await seedStorage(ctx.page, { profile: false }); await home(ctx); },
}, [
  { id: "tour-new-video", name: "Sample tour, New video", open: async ({ page }) => { await openSample(page); await mark(page, "new-video"); await expect(id(page, "nv-continue")).toBeEnabled({ timeout: 60_000 }); }, timeout: 120_000 },
  { id: "tour-plan", name: "Sample tour, Check the plan", open: async ({ page }) => { await id(page, "nv-continue").click(); await mark(page, "plan"); await expect(id(page, "plan-make-cut")).toBeEnabled({ timeout: 60_000 }); }, timeout: 120_000 },
  { id: "tour-cut", name: "Sample tour, Making the cut", open: async ({ page }) => { await id(page, "plan-make-cut").click(); await mark(page, "cut"); await expect(id(page, "cut-question").or(id(page, "cut-done")).first()).toBeVisible({ timeout: 90_000 }); }, timeout: 120_000 },
  { id: "tour-editor", name: "Sample tour, the editor", open: async ({ page }) => { await go(page, "#/editor"); await program(page); await mark(page, "editor"); }, timeout: 90_000 },
]);

export const GROUPS: readonly Group[] = [FIRST_RUN, FRESH, SAMPLE, HOME, OLD_BRIDGE, PLAN, CHECK, EDITOR, DONE, HOSTED];
/** What the made-up person wrote, said or named: never the app's words, wherever they show (p28-measure.ts). */
export const OWN_TEXTS: readonly string[] = [...new Set([
  ...VIDEOS.map((video) => video.name), "Six hours of editing", "The feature I deleted", "One coral at a time",
  STORY, "Start with the feature I loved and deleted",
  ...LINES.flatMap((line) => [line.text, ...("shotNote" in line && line.shotNote ? [line.shotNote] : [])]), ...SHOOT_LINES.map((line) => line.text),
  ...MEMORY.flatMap((line) => [line.text, line.said]),
])];
export const SCREENS: readonly Screen[] = GROUPS.flatMap((g) => g.screens);

/** The drawn footage, made once and only when a group needs it. */
let made: Shoot | undefined;
export const shoot = (): Shoot => (made ??= drawnShoot());
export { freePort };
