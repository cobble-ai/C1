import { beforeEach, describe, expect, it, vi } from "vitest";

/** Prompt 19: studying a reel, study_reel, a studied reel as a format source, and links pasted in the chat. */
const projects = vi.hoisted(() => ({ list: [] as Array<{ id: string; name: string }> }));
vi.mock("../projects", () => ({ listProjects: async () => projects.list }));
vi.mock("../auto-save", () => ({ autoSaveManager: { latestRecord: async () => null } }));
const api = vi.hoisted(() => ({
  cache: [] as Array<{ id: string; hasVideo: boolean; reel: unknown }>,
  downloads: [] as string[],
  videos: [] as string[],
}));
const REEL = { code: "Dg9JAcch-b6", url: "https://www.instagram.com/reel/Dg9JAcch-b6/", handle: "natgeo", name: "National Geographic", caption: "See you in reef city.", kind: "reel", likes: 115385, comments: 450, views: null, postedAt: 1797354006, thumb: "https://scontent.cdninstagram.com/fixture/reel.jpg", videoUrl: null, width: 720, height: 1280, signedIn: false };
vi.mock("./ig-api", async (original) => ({
  ...(await original<typeof import("./ig-api")>()),
  igCacheList: async () => api.cache,
  igDownload: async (input: string) => {
    api.downloads.push(input);
    return { id: REEL.code, reel: REEL, hasVideo: true, bytes: 10, savedAt: 1 };
  },
  igReel: async () => REEL,
  igVideo: async (id: string) => {
    api.videos.push(id);
    return new File(["x"], `${id}.mp4`, { type: "video/mp4" });
  },
  igThumb: async () => "blob:thumb",
}));

const { useProjectStore } = await import("../../stores/project-store");
const { useScriptUi } = await import("../../video-plan/script-store");
const { useInspirationStore } = await import("../../stores/inspiration-store");
const { useInstagramStore } = await import("../../stores/instagram-store");
const { handlePlanTool } = await import("../../agent-bridge/plan-tools");
const { handleInspirationTool } = await import("../../agent-bridge/inspiration-tools");
const { frameTimes, studyReels, breakdownPrompt, forgetStudy, NO_AGENT_NOTE, timedTranscript } = await import("./study");
const { linkContext } = await import("./install");

const READING = {
  name: "Dg9JAcch-b6.mp4",
  seconds: 12,
  analysed: 12,
  words: [{ text: "See", start: 0.3, end: 0.5 }, { text: "you", start: 0.5, end: 0.7 }, { text: "here.", start: 0.7, end: 1 }, { text: "Then", start: 5, end: 5.3 }, { text: "this.", start: 5.3, end: 5.6 }],
  captions: { frames: 10, seen: 8, weight: "bold", color: "#ffffff", edge: "shadow", position: "bottom", wordsPerCaption: 2 },
  cuts: 3,
  broll: 0.4,
  notes: [],
  cutTimes: [1.2, 4, 8],
  textAt: [{ time: 0, text: true }],
};
const deps = (agent = false, asked: unknown[] = []) => ({
  read: vi.fn(async () => READING) as never,
  grab: vi.fn(async (_file: File, times: readonly number[]) => times.map((time) => ({ time, data: "AAAA" }))) as never,
  agentReady: () => agent,
  askAgent: (items: unknown[]) => (asked.push(...items), true),
});
const BREAKDOWN = { hook: "Opens on the reef with one spoken line", format: "Nature b-roll with a voice-over", pace: "A cut every 3 s", captions: "Bold white, 2 words at a time", roll: "All b-roll, no speaker", length: "12 s; the payoff (the shark) lands at 8 s", payoff: "The shark at 8 s", numbers: "115K likes, 450 comments; views hidden", whyItWorked: "My guess: the reveal comes late, so people watch to the end." };

beforeEach(() => {
  forgetStudy();
  useProjectStore.setState((s) => ({ hasOpenProject: true, project: { ...s.project, videoPlan: undefined } }));
  useScriptUi.setState({ question: null, asked: {}, choices: [], offers: [], justWrite: {}, rewriteAsk: null });
  useInspirationStore.setState({ items: [] });
  useInstagramStore.setState({ view: { kind: "profile", handle: "natgeo" }, profiles: {}, reels: {}, ticked: ["Dg9JAcch-b6"], study: null, myHandle: "" });
  api.cache = [];
  api.downloads = [];
  api.videos = [];
});

describe("frames to study", () => {
  it("takes every 0.5 s for the first 3 s, then one per shot", () => {
    expect(frameTimes(12, [1.2, 4, 8])).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3.5, 6, 10]);
  });
  it("never takes more than 24", () => {
    const cuts = Array.from({ length: 80 }, (_, i) => 3.5 + i);
    const times = frameTimes(90, cuts);
    expect(times).toHaveLength(24);
    expect(times.slice(0, 6)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
  });
  it("writes the transcript with times", () => {
    expect(timedTranscript(READING.words)).toBe("0.3 s: See you here.\n5.0 s: Then this.");
  });
});

describe("studying", () => {
  it("downloads, reads and saves a card that remembers its profile; with no agent, transcript and numbers only", async () => {
    const [item] = await studyReels(["Dg9JAcch-b6"], deps(false));
    expect(api.downloads).toEqual(["https://www.instagram.com/reel/Dg9JAcch-b6/"]);
    const saved = useInspirationStore.getState().items[0];
    expect(saved.id).toBe(item.id);
    expect(saved).toMatchObject({ status: "ready", videoKept: true, source: { handle: "natgeo", likes: 115385, views: null, fromProfile: "natgeo", cutTimes: [1.2, 4, 8] } });
    expect(saved.transcript).toContain("See you here.");
    expect(saved.card?.hook).toBeDefined();
    expect(saved.breakdown).toBeUndefined();
    expect(useInstagramStore.getState().study).toMatchObject({ done: 1, active: false, step: NO_AGENT_NOTE });
    expect(useInstagramStore.getState().ticked).toEqual([]);
  });

  it("uses the copy already downloaded", async () => {
    api.cache = [{ id: "Dg9JAcch-b6", hasVideo: true, reel: REEL }];
    await studyReels(["Dg9JAcch-b6"], deps(false));
    expect(api.downloads).toEqual([]);
  });

  it("asks a connected agent to write the breakdown", async () => {
    const asked: Array<{ id: string }> = [];
    await studyReels(["Dg9JAcch-b6"], deps(true, asked));
    expect(asked).toHaveLength(1);
    const prompt = breakdownPrompt(asked as never);
    expect(prompt).toContain("study_reel");
    expect(prompt).toContain("Take the structure, not the words");
    expect(prompt).toContain("Never say a reel did well unless its numbers show it");
    // Part 4: after studying, a summary tied to the story, then format cards that name the reel as their source.
    expect(prompt).toContain("how it fits the story");
    expect(prompt).toContain("offer_formats");
    expect(prompt).toContain('source "inspiration"');
  });
});

describe("study_reel", () => {
  it("returns frames, transcript and real numbers, then saves the breakdown; read_inspiration shows it", async () => {
    const [item] = await studyReels(["Dg9JAcch-b6"], deps(false));
    const read = await handleInspirationTool("study_reel", { id: item.id });
    expect(read.isError).toBeFalsy();
    expect(read.images?.length).toBe(9);
    expect(read.text).toContain("@natgeo's reel");
    expect(read.text).toContain("115.4K likes");
    expect(read.text).toContain("views not shown");
    expect(read.text).toContain("0.3 s: See you here.");
    expect(read.text).toContain("Cuts at 1.2 s, 4 s, 8 s");

    const saved = await handleInspirationTool("study_reel", { id: item.id, breakdown: BREAKDOWN });
    expect(saved.text).toMatch(/^Done/);
    expect(useInspirationStore.getState().items[0].breakdown).toEqual(BREAKDOWN);
    const again = await handleInspirationTool("read_inspiration", { id: item.id });
    expect(again.text).toContain("Why it may have worked (a guess): My guess");
    expect(again.text).toContain("studied from @natgeo's profile");
  });

  it("refuses a breakdown with a field missing, and praise with no numbers behind it", async () => {
    const [item] = await studyReels(["Dg9JAcch-b6"], deps(false));
    expect((await handleInspirationTool("study_reel", { id: item.id, breakdown: { ...BREAKDOWN, payoff: "" } })).text).toContain("missing payoff");
    useInspirationStore.getState().setStudied(item.id, { source: { ...useInspirationStore.getState().items[0].source!, likes: null } });
    const praise = await handleInspirationTool("study_reel", { id: item.id, breakdown: { ...BREAKDOWN, whyItWorked: "It went viral because of the shark." } });
    expect(praise.isError).toBe(true);
    expect(praise.text).toContain("can't say it did well");
  });

  it("only studies reels the person picked", async () => {
    useInspirationStore.getState().addLink("https://www.instagram.com/reel/Dg9JAcch-b6/");
    const link = useInspirationStore.getState().items[0];
    const result = await handleInspirationTool("study_reel", { id: link.id });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("never open Instagram yourself");
  });
});

describe("a studied reel as a format source", () => {
  const formats = (sourceName: string) => ({ cards: [{ format: "Reveal at the end", hook: "Wait for it.", length: "about 15 s", source: "inspiration", sourceName }, { format: "Storytime", hook: "4 days ago…", length: "about 40 s", source: "common" }] });

  it("names the reel with its real numbers", async () => {
    const [item] = await studyReels(["Dg9JAcch-b6"], deps(false));
    await handlePlanTool("set_brief", { story: "the shark", angle: "The reveal" });
    const result = await handlePlanTool("offer_formats", formats(item.name));
    expect(result.isError).toBeFalsy();
    const card = useScriptUi.getState().offers[0].cards[0] as { reel?: unknown };
    expect(card.reel).toEqual({ code: "Dg9JAcch-b6", handle: "natgeo", views: null, likes: 115385, thumb: REEL.thumb });
  });

  it("marks the person's own best reel", async () => {
    useInstagramStore.setState({ myHandle: "natgeo" });
    const [item] = await studyReels(["Dg9JAcch-b6"], deps(false));
    useInspirationStore.getState().setStudied(item.id, { source: { ...useInspirationStore.getState().items[0].source!, views: 40000 } });
    await handlePlanTool("set_brief", { story: "the shark", angle: "The reveal" });
    await handlePlanTool("offer_formats", formats(item.name));
    expect(useScriptUi.getState().offers[0].cards[0]).toMatchObject({ reel: { mine: true, best: true, views: 40000 } });
  });
});

describe("links in the chat", () => {
  it("tells Claude what was pasted and to wait", () => {
    const words = linkContext("look at https://www.instagram.com/natgeo/?igsh=x");
    expect(words).toContain("the profile @natgeo");
    expect(words).toContain("stop and wait");
    expect(words).toContain("Never ask to open Instagram yourself");
    expect(linkContext("no links here")).toBe("");
  });
});
