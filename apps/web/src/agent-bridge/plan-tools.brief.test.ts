import { beforeEach, describe, expect, it, vi } from "vitest";

/** Prompt 18: the brief tools, the order (no script lines before an angle and a format and hook), and the skip paths. */
const projects = vi.hoisted(() => ({ list: [] as Array<{ id: string; name: string; duration?: number }>, records: {} as Record<string, unknown> }));
vi.mock("../services/projects", () => ({ listProjects: async () => projects.list }));
vi.mock("../services/auto-save", () => ({
  autoSaveManager: { latestRecord: async (id: string) => (projects.records[id] ? { data: JSON.stringify(projects.records[id]) } : null) },
}));

const { useProjectStore } = await import("../stores/project-store");
const { planState } = await import("../video-plan/plan-commands");
const { useScriptUi } = await import("../video-plan/script-store");
const { useInspirationStore } = await import("../stores/inspiration-store");
const { describePlan, handlePlanTool, usualFormat } = await import("./plan-tools");
const { scriptContext } = await import("../video-plan/script-context");

const call = (tool: string, args: Record<string, unknown> = {}) => handlePlanTool(tool, args);
const id = () => useProjectStore.getState().project.id;
const DRAFT = { lines: [{ role: "hook", text: "This guy just messaged me." }, { text: "He said my app makes boring edits." }, { role: "end", text: "Come build with me." }] };
const ANGLES = { cards: [{ title: "Fix the app, straight up", why: "a plain build story" }, { title: "Call Carl out, then demo the fix", why: "conflict, then proof" }, { title: "The funny things during the fix", why: "people share laughs" }] };
const FORMATS = { cards: [{ format: "Time-lapse build-along", hook: "This guy just messaged me. Come build with me.", length: "about 30 s", source: "common" }, { format: "Storytime", hook: "4 days ago I launched my startup and…", length: "about 45 s", source: "common" }] };

beforeEach(() => {
  useProjectStore.setState((s) => ({ hasOpenProject: true, project: { ...s.project, videoPlan: undefined } }));
  useScriptUi.setState({ question: null, asked: {}, choices: [], offers: [], justWrite: {}, rewriteAsk: null });
  useInspirationStore.setState({ items: [] });
  projects.list = [];
  projects.records = {};
});

describe("the order: angle, then format and hook, then lines", () => {
  it("refuses script lines while the brief has no angle, then no format and hook", async () => {
    await call("set_brief", { story: "cheesy carl said my app makes boring edits" });
    const early = await call("plan_set", DRAFT);
    expect(early.isError).toBe(true);
    expect(early.text).toContain("offer_angles");
    expect(planState()!.plan.lines).toHaveLength(0);
    expect((await call("plan_insert_line", { text: "x" })).isError).toBe(true);

    await call("set_brief", { angle: "Call Carl out, then demo the fix" });
    const stillEarly = await call("plan_set", DRAFT);
    expect(stillEarly.text).toContain("offer_formats");

    await call("set_brief", { format: "Time-lapse build-along", hook: "This guy just messaged me." });
    expect(planState()!.plan.brief?.stage).toBe("script");
    expect((await call("plan_set", DRAFT)).isError).toBeFalsy();
    expect(planState()!.plan.lines).toHaveLength(3);
    // A shot planned after the draft moves the strip to Shots.
    await call("plan_set_layout", { lineId: planState()!.plan.lines[1].id, layout: "screen-only", shotNote: "screen time-lapse of the fix, 20 s → 4 s" });
    expect(planState()!.plan.brief?.stage).toBe("shots");
  });

  it("a plan with no brief (pasted or written by hand) is not held back", async () => {
    expect((await call("plan_set", DRAFT)).isError).toBeFalsy();
    expect(planState()!.plan.brief).toBeUndefined();
  });

  it("the hook they picked goes in word for word, over the limit or not", async () => {
    const hook = "Two months ago I left school for this, and tomorrow I find out if it was worth it.";
    await call("set_brief", { story: "s", angle: "A", format: "F", hook });
    const shorter = await call("plan_set", { lines: [{ role: "hook", text: "Tomorrow I find out this time." }, { role: "end", text: "See you tomorrow." }] });
    expect(shorter.isError).toBe(true);
    expect(shorter.text).toContain(hook);
    expect(planState()!.plan.lines).toHaveLength(0);
    // Split over the first lines is still their hook.
    const split = await call("plan_set", { lines: [{ role: "hook", text: "Two months ago I left school for this," }, { text: "and tomorrow I find out if it was worth it." }, { role: "end", text: "See you tomorrow." }] });
    expect(split.isError).toBeFalsy();
    // Once there is a script, they can ask for another hook.
    expect((await call("plan_set", { confirmOverwrite: true, lines: [{ role: "hook", text: "Was it worth it?" }, { role: "end", text: "See you tomorrow." }] })).isError).toBeFalsy();
  });

  it("a hook on a card fits the word limit, so nothing has to shorten it later", async () => {
    await call("set_brief", { angle: "A" });
    const long = await call("offer_formats", { cards: [{ ...FORMATS.cards[0], hook: "Two months ago I left school for this, and tomorrow I find out if it was worth it." }, FORMATS.cards[1]] });
    expect(long.isError).toBe(true);
    expect(long.text).toContain("limit is 12");
  });

  it("offer_formats waits for an angle", async () => {
    await call("set_brief", { story: "something happened" });
    expect((await call("offer_formats", FORMATS)).text).toContain("not picked an angle");
  });
});

describe("set_brief", () => {
  it("labels nothing as Claude's pick until the person says just write it", async () => {
    const refused = await call("set_brief", { angle: "Prove Carl wrong", claudesPick: ["angle"] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("just write it");
    expect((await call("set_brief", { story: "x", claudesPick: ["story"] })).isError).toBe(true);
  });

  it("after just write it, every line Claude filled shows as its pick, even when it forgot to say so", async () => {
    await call("set_brief", { story: "cheesy carl said my app makes boring edits" });
    useScriptUi.getState().setJustWrite(id(), true);
    const result = await call("set_brief", { angle: "Prove Carl wrong by building", format: "Storytime", hook: "4 days ago I launched my startup and…", claudesPick: ["angle"] });
    expect(result.isError).toBeFalsy();
    const brief = planState()!.plan.brief!;
    expect(brief.story?.by).toBe("person");
    expect([brief.angle?.by, brief.format?.by, brief.hook?.by]).toEqual(["claude", "claude", "claude"]);
    expect(result.text).toContain("(Claude's pick)");
    expect((await call("plan_set", DRAFT)).isError).toBeFalsy();
    expect(describePlan(planState())).toContain("Angle: “Prove Carl wrong by building” (Claude's pick)");
  });

  it("just write it with nothing chosen tells the agent to save its picks first", async () => {
    await call("set_brief", { story: "something" });
    useScriptUi.getState().setJustWrite(id(), true);
    const result = await call("plan_set", DRAFT);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("claudesPick");
  });

  it("will not jump to shots with no lines", async () => {
    await call("set_brief", { angle: "A", format: "F", hook: "H" });
    expect((await call("set_brief", { stage: "shots" })).text).toContain("no script lines");
  });
});

describe("offer_angles", () => {
  it("puts 3 cards in the chat and asks for no lines", async () => {
    const result = await call("offer_angles", ANGLES);
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("Write no script lines");
    const offer = useScriptUi.getState().offers[0];
    expect(offer).toMatchObject({ kind: "angles", projectId: id() });
    expect(offer.cards).toHaveLength(3);
  });

  it("refuses one idea worded three ways", async () => {
    const result = await call("offer_angles", { cards: [{ title: "Prove Carl wrong by building features", why: "a" }, { title: "Prove Carl wrong by building more features", why: "b" }, { title: "The funny side", why: "c" }] });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("truly different");
  });

  it("a new offer closes the open one", async () => {
    await call("offer_angles", ANGLES);
    await call("offer_angles", { cards: ANGLES.cards.slice(0, 2) });
    const [first, second] = useScriptUi.getState().offers;
    // Prompt 24: replaced, not answered, so it leaves the chat (only the newest set is live).
    expect(first.picked).toBe("replaced");
    expect(second.picked).toBeUndefined();
  });
});

describe("offer_formats: honest sources", () => {
  beforeEach(async () => {
    await call("set_brief", { angle: "Call Carl out, then demo the fix" });
  });

  it("with no past videos and no inspiration, a card that claims either is refused", async () => {
    const past = await call("offer_formats", { cards: [{ ...FORMATS.cards[0], source: "past-video", sourceName: "Leaving school to build" }, FORMATS.cards[1]] });
    expect(past.isError).toBe(true);
    expect(past.text).toContain("no past videos");
    expect(past.text).toContain("Never claim research");
    const insp = await call("offer_formats", { cards: [{ ...FORMATS.cards[0], source: "inspiration", sourceName: "Some reel" }, FORMATS.cards[1]] });
    expect(insp.text).toContain("board is empty");
    expect((await call("offer_formats", FORMATS)).isError).toBeFalsy();
  });

  it("names a past video or an inspiration item only when it is theirs", async () => {
    projects.list = [{ id: "v1", name: "Leaving school to build" }];
    useInspirationStore.setState({ items: [{ id: "i1", kind: "link", name: "Time-lapse coding reel", note: "", addedAt: 0, status: "ready", notes: [], edited: [] } as never] });
    const result = await call("offer_formats", { cards: [{ ...FORMATS.cards[0], source: "past-video", sourceName: "leaving school to build" }, { ...FORMATS.cards[1], source: "inspiration", sourceName: "Time-lapse coding reel" }] });
    expect(result.isError, result.text).toBeFalsy();
    const cards = useScriptUi.getState().offers.at(-1)!.cards as Array<{ sourceName?: string }>;
    expect(cards.map((c) => c.sourceName)).toEqual(["Leaving school to build", "Time-lapse coding reel"]);
    expect((await call("offer_formats", { cards: [{ ...FORMATS.cards[0], source: "past-video", sourceName: "A video I never made" }, FORMATS.cards[1]] })).isError).toBe(true);
  });

  it("puts their usual format first when their last 3 videos used it", async () => {
    projects.list = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }];
    for (const p of projects.list) projects.records[p.id] = { videoPlan: { plan: { lines: [], brief: { stage: "shots", reached: "shots", format: { text: "Storytime", by: "person" } } } } };
    const result = await call("offer_formats", FORMATS);
    expect(result.text).toContain("their usual");
    const cards = useScriptUi.getState().offers.at(-1)!.cards as Array<{ format: string; usual?: boolean }>;
    expect(cards[0]).toMatchObject({ format: "Storytime", usual: true });
    expect(cards[1].usual).toBeUndefined();
  });

  it("puts their last video's format first, marked your last one, like that video (prompt 21)", async () => {
    projects.list = [{ id: "a", name: "Sixteen days to shipped" }];
    projects.records.a = { videoPlan: { plan: { lines: [], brief: { stage: "shots", reached: "shots", format: { text: "Storytime", by: "person" } } } } };
    const result = await call("offer_formats", FORMATS);
    expect(result.isError, result.text).toBeFalsy();
    expect(result.text).toContain("last video");
    const cards = useScriptUi.getState().offers.at(-1)!.cards as Array<{ format: string; last?: boolean; source: string; sourceName?: string }>;
    expect(cards[0]).toMatchObject({ format: "Storytime", last: true, source: "past-video", sourceName: "Sixteen days to shipped" });
    // Without that format among the cards, the agent is asked once to include it.
    const without = await call("offer_formats", { cards: [FORMATS.cards[0], { ...FORMATS.cards[0], format: "Demo", hook: "Here it is running." }] });
    expect(without.isError).toBe(true);
    expect(without.text).toContain("Sixteen days to shipped");
  });

  it("usualFormat needs 3 videos with the same format", () => {
    const b = (format?: string) => ({ name: "x", format, open: false });
    expect(usualFormat([b("Storytime"), b("storytime"), b("Storytime!")])).toBe("Storytime");
    expect(usualFormat([b("Storytime"), b("Time-lapse"), b("Storytime")])).toBeUndefined();
    expect(usualFormat([b("Storytime"), b("Storytime")])).toBeUndefined();
    expect(usualFormat([b("Storytime"), b(undefined), b("Storytime")])).toBeUndefined();
  });
});

describe("the screen's context follows the stage", () => {
  it("says what to do now and keeps the order rule in every message", async () => {
    await call("set_brief", { story: "cheesy carl said my app makes boring edits" });
    const first = scriptContext(true, "cheesy carl said my app makes boring edits");
    expect(first).toContain("Don't write script lines until the person has picked an angle and a format and hook, unless they say just write it.");
    expect(first).toContain("Never invent research.");
    expect(first).toContain("Now at Angle");
    expect(first).not.toContain("At most 3 questions");
    await call("set_brief", { angle: "Call Carl out" });
    expect(scriptContext(false, "Angle 2: Call Carl out")).toContain("Now at Format & hook");
    expect(scriptContext(false, "Angle 2: Call Carl out")).toContain("Don't write script lines until");
  });

  it("just write it typed in the chat switches to Claude's picks", async () => {
    await call("set_brief", { story: "x" });
    expect(scriptContext(false, "just write it")).toContain("claudesPick");
    expect(scriptContext(false, "Just write it please")).toContain("claudesPick");
    expect(scriptContext(false, "I just want to write it myself")).not.toContain("claudesPick");
  });
});
