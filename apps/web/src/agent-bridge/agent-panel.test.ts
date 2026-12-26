import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: Array<Record<string, unknown>> = [];
let listener: ((message: Record<string, unknown>) => void) | null = null;
vi.mock("./client", () => ({
  onCompanionControl: (fn: (message: Record<string, unknown>) => void) => { listener = fn; return () => undefined; },
  sendToCompanion: (message: Record<string, unknown>) => { sent.push(message); return true; },
  // Already paired when the panel first appears: the editor pairs on the projects page.
  getBridgeSnapshot: () => bridge.now,
  subscribeBridge: (fn: () => void) => { bridge.listeners.add(fn); return () => bridge.listeners.delete(fn); },
}));
/** The bridge the panel sees: a test makes it out of date, then fresh again. */
const bridge = vi.hoisted(() => ({ now: { status: "paired", outdated: false, checked: true } as Record<string, unknown>, listeners: new Set<() => void>() }));
const setBridge = (next: Record<string, unknown>) => { bridge.now = { ...bridge.now, ...next }; for (const fn of bridge.listeners) fn(); };
vi.mock("./version-timeline", () => ({
  addVersions: () => ["v-plan"],
  projectOfVersion: () => { throw new Error("not in this test"); },
  removeVersion: vi.fn(),
  switchToVersion: vi.fn(),
  captureFrontCut: () => ({ timeline: { tracks: [] } }),
  restoreFrontCut: vi.fn(),
}));

vi.mock("./checkpoints", () => ({
  saveCheckpoint: (id: string) => { checkpoints.saved.push(id); return {}; },
  checkpointOf: (id: string) => (checkpoints.saved.includes(id) ? { id } : undefined),
  restoreCheckpoint: (point: { id: string }) => { checkpoints.restored.push(point.id); },
  handEditsSince: () => checkpoints.handEdits,
}));
const checkpoints = vi.hoisted(() => ({ saved: [] as string[], restored: [] as string[], handEdits: 0 }));

const { changeInWords, chatContext, installAgentPanel, isToolDenial, plainWords, shortElapsed, summaryOf, usePanel } = await import("./agent-panel");

const { useProjectStore } = await import("../stores/project-store");

// The panel appears after the editor paired, so the "paired" message has already gone by.
installAgentPanel();
const sentAtInstall = [...sent];

const companion = (message: Record<string, unknown>) => listener!(message);
const run = (runId: string, event: Record<string, unknown>) => companion({ type: "run", runId, event });
const card = (id: string) => usePanel.getState().cards.find((item) => item.id === id)!;

describe("agent panel", () => {
  beforeEach(() => {
    installAgentPanel();
    sent.length = 0;
    usePanel.setState({ mode: "agent", cards: [], history: [], cli: { type: "agent-cli", state: "ready", kind: "claude", name: "Claude Code" } });
  });

  it("says the mode and asks which agent is there each time it pairs, and ends a run the companion lost", () => {
    usePanel.getState().setMode("plan");
    expect(usePanel.getState().send("Tighten the opening")).toBe(true);
    const id = usePanel.getState().cards[0].id;
    sent.length = 0;
    companion({ type: "paired" });
    expect(sent).toEqual([{ type: "mode", mode: "plan" }, { type: "cli-check" }]);
    expect(card(id).state).toBe("failed");
  });

  it("says nothing changed only when the video itself is the same, whatever the tool was called", () => {
    const ended = (tool: string, touch: boolean) => {
      expect(usePanel.getState().send("Add a title")).toBe(true);
      const id = usePanel.getState().cards.at(-1)!.id;
      run(id, { kind: "step", id: "t", tool, state: "running" });
      if (touch) useProjectStore.setState((state) => ({ project: { ...state.project, modifiedAt: state.project.modifiedAt + 1 } }));
      run(id, { kind: "step-end", id: "t", ok: true });
      run(id, { kind: "end", ok: true, exitCode: 0, text: "Done." });
      return card(id);
    };
    expect(ended("read_timeline", false).untouched).toBe(true);
    expect(ended("a_tool_added_later", true).untouched).toBe(false);
    expect(ended("add_texts", true).edits).toBe(1);
  });

  it("lets a message through while Cobble takes its own second look, and once only", () => {
    const { send } = usePanel.getState();
    expect(send("Put it right.", { context: "Measured: too short.", auto: true })).toBe(true);
    const own = usePanel.getState().cards.at(-1)!.id;
    run(own, { kind: "started", agent: "claude" });
    sent.length = 0;
    expect(send("split screen: me on top")).toBe(true);
    // The second look is asked to stop; what the person said is held, on screen, until it has.
    expect(sent).toEqual([{ type: "run-stop", runId: own }]);
    expect(usePanel.getState().waiting?.prompt).toBe("split screen: me on top");
    run(own, { kind: "end", ok: false, stopped: true, exitCode: null, text: "" });
    expect(usePanel.getState().waiting).toBeUndefined();
    expect(usePanel.getState().cards.map((item) => [item.prompt, item.state])).toEqual([["Put it right.", "stopped"], ["split screen: me on top", "starting"]]);
    // Something the person asked for is never cut short by the next message, and Cobble never stops itself.
    expect(send("and a title")).toBe(false);
    expect(send("Put it right.", { auto: true })).toBe(false);
  });

  it("asks which agent is there when it appears after the editor already paired", () => {
    expect(sentAtInstall).toEqual([{ type: "mode", mode: "agent" }, { type: "cli-check" }]);
  });

  it("turns a run's stream into plain words, with no tool names", () => {
    expect(usePanel.getState().send("Cut the pauses")).toBe(true);
    const { id } = usePanel.getState().cards[0];
    expect(sent.at(-1)).toEqual({ type: "run-start", runId: id, prompt: "Cut the pauses", mode: "agent", model: usePanel.getState().model });
    // One at a time.
    expect(usePanel.getState().send("Something else")).toBe(false);
    run(id, { kind: "started", agent: "Claude Code" });
    run(id, { kind: "session", sessionId: "s-1" });
    run(id, { kind: "step", id: "t1", tool: "read_transcript", state: "running" });
    expect(card(id).steps).toEqual([{ id: "t1", words: "Reading what was said", did: "Read what was said", state: "running" }]);
    run(id, { kind: "step-end", id: "t1", ok: true });
    run(id, { kind: "step", id: "t2", tool: "edit_cut", state: "running" });
    run(id, { kind: "step-end", id: "t2", ok: false, refused: "ask", text: "Ask mode: this would change the edit, so it was not done. Switch to Agent or Plan." });
    run(id, { kind: "say", text: "I called `mcp__cobble__edit_cut` and `read_timeline`.\n```json\n{\"a\":1}\n```" });
    expect(card(id).said).toBe("I called cutting a part out and looking at the timeline.");
    run(id, { kind: "end", ok: true, exitCode: 0, text: "Cut two pauses." });
    expect(card(id)).toMatchObject({ state: "done", result: "Cut two pauses.", sessionId: "s-1" });
    expect(card(id).steps.map((step) => [step.words, step.state, step.reason])).toEqual([
      ["Reading what was said", "done", undefined],
      ["Cutting a part out", "refused", "Not done in Ask mode: this would change the edit."],
    ]);
    expect(JSON.stringify(card(id).steps)).not.toMatch(/edit_cut|read_transcript|mcp__/);
  });

  it("turns a tool the agent's permissions denied into one plain line, never its raw text", () => {
    const raw = "Permission to use mcp__cobble__plan_set has been denied because Claude Code is running in don't ask mode.";
    expect(isToolDenial(raw)).toBe(true);
    expect(isToolDenial("Claude requested permissions to use mcp__cobble__plan_read, but you haven't granted it yet.")).toBe(true);
    expect(isToolDenial("Ask mode: this would change the edit, so it was not done. Switch to Agent or Plan.")).toBe(false);
    expect(isToolDenial("No clip with that id.")).toBe(false);

    usePanel.getState().send("Write my script");
    const { id } = usePanel.getState().cards[0];
    run(id, { kind: "started", agent: "Claude Code" });
    run(id, { kind: "step", id: "t1", tool: "plan_set", state: "running" });
    run(id, { kind: "step-end", id: "t1", ok: false, text: raw });
    run(id, { kind: "step", id: "t2", tool: "plan_read", state: "running" });
    run(id, { kind: "step-end", id: "t2", ok: false, text: raw.replace("plan_set", "plan_read") });
    run(id, { kind: "say", text: "The plan tools were denied (don't ask mode). Could you allow them?" });
    expect(card(id).said).toBeUndefined();
    run(id, { kind: "end", ok: true, exitCode: 0, text: "I couldn't write the script: permission to use plan_set was denied in don't ask mode." });
    expect(card(id).denied).toBe(true);
    expect(card(id).result).toBeUndefined();
    expect(card(id).steps.map((step) => [step.state, step.reason])).toEqual([["not-done", undefined], ["not-done", undefined]]);
    const { denied: _flag, ...shown } = card(id);
    expect(JSON.stringify(shown)).not.toMatch(/don't ask|denied|permission/i);
  });

  it("retries the same request, and continues the agent's session", () => {
    usePanel.getState().send("Add captions");
    const { id } = usePanel.getState().cards[0];
    run(id, { kind: "session", sessionId: "s-9" });
    run(id, { kind: "end", ok: false, exitCode: 1, text: "It failed." });
    expect(usePanel.getState().retry(id)).toBe(true);
    const retry = sent.at(-1)!;
    expect(retry).toMatchObject({ type: "run-start", prompt: "Add captions", mode: "agent" });
    expect(retry.runId).not.toBe(id);
    run(retry.runId as string, { kind: "end", ok: true, exitCode: 0, text: "Done." });
    expect(usePanel.getState().send("Make them bigger", { resume: "s-9" })).toBe(true);
    expect(sent.at(-1)).toMatchObject({ prompt: "Make them bigger", resume: "s-9" });
  });

  it("shows a terminal agent's plan as a card, and applies it as its own run", () => {
    usePanel.getState().setMode("plan");
    companion({ type: "plan", runId: "", agent: "Claude Code", summary: "Tighten it", steps: ["Cut the first pause.", "Add captions."] });
    const plan = usePanel.getState().cards[0];
    expect(plan).toMatchObject({ fromTerminal: true, prompt: "Plan from Claude Code in Terminal", plan: { summary: "Tighten it", steps: ["Cut the first pause.", "Add captions."] } });
    expect(usePanel.getState().apply(plan.id, true)).toBe(true);
    expect(sent.at(-1)).toMatchObject({ type: "run-start", mode: "plan", apply: { steps: ["Cut the first pause.", "Add captions."], versionId: "v-plan" } });
    expect(card(plan.id).appliedBy).toBe(sent.at(-1)!.runId);
    // A plan is applied once.
    expect(usePanel.getState().apply(plan.id, false)).toBe(false);
  });

  it("says what changed in a few words", () => {
    const item = (id: string, start: number, extra: object = {}) => [id, { id, kind: "clip", start, duration: 4, track: "t", mediaId: "m", inPoint: 0, outPoint: 4, speed: 1, ...extra }] as const;
    const work = (items: ReadonlyArray<readonly [string, object]>, captions = "[]") => ({ items: new Map(items), captions }) as never;
    const before = work([item("a", 0), item("b", 4, { inPoint: 4, outPoint: 8 })]);
    // A split: one more clip. A trim of another, and new captions.
    expect(changeInWords(before, work([item("a", 0, { duration: 2, outPoint: 2 }), item("a2", 2, { duration: 2, inPoint: 2 }), item("b", 4, { inPoint: 4, outPoint: 8 })], "[1]"))).toBe("Now 3 clips (was 2), changed the captions.");
    expect(changeInWords(before, work([item("a", 0, { duration: 3, outPoint: 3 }), item("b", 4, { inPoint: 4, outPoint: 8 })]))).toBe("Trimmed or retimed 1 clip.");
    expect(changeInWords(before, before)).toBe("Nothing on the timeline changed.");
    expect(changeInWords(before, before, true)).toBe("Changed a setting, such as colour or volume.");
    expect(plainWords("**Before you post:**\n- **Title:** too long\n- 2 * 3 is 6")).toBe("Before you post:\n• Title: too long\n• 2 * 3 is 6");
    expect(plainWords("Use `some_unknown_thing`.")).toBe("Use `some_unknown_thing`.");
  });

  it("sends the chosen model with each run, and remembers it", () => {
    expect(usePanel.getState().model).toBe("claude-opus-5-5");
    usePanel.getState().setModel("claude-haiku-5-5");
    expect(localStorage.getItem("cobble-agent-model")).toBe("claude-haiku-5-5");
    usePanel.getState().setModel("gpt-4" as never);
    expect(usePanel.getState().model).toBe("claude-haiku-5-5");
    usePanel.getState().send("Add captions");
    expect(sent.at(-1)).toMatchObject({ type: "run-start", model: "claude-haiku-5-5" });
    usePanel.getState().setModel("claude-opus-5-5");
  });

  it("starts a new chat, keeps the old one in the history, and brings it back", () => {
    usePanel.getState().send("Cut the pauses");
    const first = usePanel.getState().cards[0].id;
    // Not while a request runs.
    expect(usePanel.getState().newChat()).toBe(false);
    run(first, { kind: "end", ok: true, exitCode: 0, text: "Cut two pauses." });
    expect(usePanel.getState().newChat()).toBe(true);
    expect(usePanel.getState().cards).toEqual([]);
    const [past] = usePanel.getState().history;
    expect(past.title).toBe("Cut the pauses");
    expect(past.cards.map((item) => item.id)).toEqual([first]);
    usePanel.getState().send("Add captions");
    const second = usePanel.getState().cards[0].id;
    run(second, { kind: "end", ok: true, exitCode: 0, text: "Added captions." });
    expect(usePanel.getState().openChat(past.id)).toBe(true);
    expect(usePanel.getState().cards.map((item) => item.id)).toEqual([first]);
    expect(usePanel.getState().history.map((item) => item.title)).toEqual(["Add captions"]);
    expect(usePanel.getState().openChat("nope")).toBe(false);
  });
});

describe("one chat, one session", () => {
  beforeEach(() => {
    sent.length = 0;
    usePanel.setState({ mode: "agent", cards: [], history: [], carry: undefined, cli: { type: "agent-cli", state: "ready", kind: "claude", name: "Claude Code" } });
  });
  const finish = (id: string, sessionId: string, text = "Done.") => {
    run(id, { kind: "started", agent: "Claude Code" });
    run(id, { kind: "session", sessionId });
    run(id, { kind: "end", ok: true, exitCode: 0, text });
  };

  it("continues the chat's session on every follow-up, and New chat starts a fresh one", () => {
    expect(usePanel.getState().send("Here is the brief")).toBe(true);
    const first = usePanel.getState().cards[0].id;
    expect(sent.at(-1)).not.toHaveProperty("resume");
    finish(first, "session-aaaa");
    for (const words of ["Ignore the music", "Now the colour", "Export it"]) {
      expect(usePanel.getState().send(words)).toBe(true);
      expect(sent.at(-1)).toMatchObject({ prompt: words, resume: "session-aaaa" });
      finish(usePanel.getState().cards.at(-1)!.id, "session-aaaa");
    }
    usePanel.getState().newChat();
    usePanel.getState().send("Something new");
    expect(sent.at(-1)).not.toHaveProperty("resume");
  });

  it("keeps the chat through a reload, per project, without the timeline snapshot", async () => {
    usePanel.getState().send("The brief");
    const id = usePanel.getState().cards[0].id;
    finish(id, "session-bbbb");
    const projectId = usePanel.getState().projectId;
    expect(projectId).toBeTruthy();
    const kept = JSON.parse(localStorage.getItem(`cobble-chat:${projectId}`)!);
    expect(kept.cards).toHaveLength(1);
    expect(kept.cards[0]).toMatchObject({ id, sessionId: "session-bbbb", prompt: "The brief" });
    expect(kept.cards[0]).not.toHaveProperty("before");
    // A fresh page: the chat and its session come back, and a follow-up resumes it.
    usePanel.setState({ cards: [], history: [], projectId: "" });
    const { useProjectStore } = await import("../stores/project-store");
    usePanel.setState({ projectId: "" });
    useProjectStore.setState({ project: { ...useProjectStore.getState().project } });
    expect(usePanel.getState().cards.map((item) => item.id)).toEqual([id]);
    usePanel.getState().send("And now the captions");
    expect(sent.at(-1)).toMatchObject({ resume: "session-bbbb" });
  });

  it("starts again with the conversation so far when the agent no longer has the session", () => {
    usePanel.getState().send("The brief");
    finish(usePanel.getState().cards[0].id, "session-cccc", "Read it all.");
    usePanel.getState().send("Ignore the music");
    const lost = usePanel.getState().cards.at(-1)!.id;
    run(lost, { kind: "end", ok: false, exitCode: 1, text: "No conversation found with session ID: session-cccc" });
    const retry = sent.at(-1)!;
    expect(retry).not.toHaveProperty("resume");
    expect(String(retry.prompt)).toMatch(/The person asked:\nThe brief[\s\S]*You answered: Read it all\.[\s\S]*Now:\nIgnore the music$/);
    expect(usePanel.getState().cards.at(-1)!.prompt).toBe("Ignore the music");
  });

  it("keeps the latest context report, and the window the agent named for that model", () => {
    usePanel.getState().send("The brief");
    const id = usePanel.getState().cards[0].id;
    run(id, { kind: "usage", used: 48_000, window: null, model: "claude-opus-5-5" });
    expect(chatContext(usePanel.getState().cards, {})).toEqual({ used: 48_000, window: null, model: "claude-opus-5-5" });
    run(id, { kind: "usage", used: 52_000, window: 200_000, model: "claude-opus-5-5" });
    expect(usePanel.getState().windows["claude-opus-5-5"]).toBe(200_000);
    // A later run that has not reached its result yet uses the window known for its model.
    expect(chatContext([{ ...card(id), usage: { used: 60_000, window: null, model: "claude-opus-5-5" } }], usePanel.getState().windows)).toEqual({ used: 60_000, window: 200_000, model: "claude-opus-5-5" });
  });

  it("a summary run opens a new chat that starts from that summary", () => {
    usePanel.getState().send("The brief");
    finish(usePanel.getState().cards[0].id, "session-dddd");
    expect(usePanel.getState().newChatWithSummary()).toBe(true);
    const summary = usePanel.getState().cards.at(-1)!;
    expect(sent.at(-1)).toMatchObject({ mode: "ask", resume: "session-dddd" });
    run(summary.id, { kind: "end", ok: true, exitCode: 0, text: "We cut the hook; colour is left." });
    expect(usePanel.getState().cards).toEqual([]);
    usePanel.getState().send("Do the colour");
    expect(sent.at(-1)).not.toHaveProperty("resume");
    expect(String(sent.at(-1)!.prompt)).toMatch(/A summary of the conversation before this one:\n\nWe cut the hook; colour is left\.[\s\S]*Now:\nDo the colour$/);
  });
});

describe("personReason (prompt 21)", () => {
  it("keeps a plain reason and drops guidance that names a tool", async () => {
    const { personReason } = await import("./agent-panel");
    expect(personReason("Not done. Open a project in Cobble first.")).toBe("Not done. Open a project in Cobble first.");
    expect(personReason("Not done. The person has not picked an angle yet. Offer angles with offer_angles first and wait for their pick.")).toBeUndefined();
    expect(personReason("Not done. Their last video, “Kettle”, was a Skip list countdown. Make one of the cards that format.")).toBeUndefined();
    expect(personReason("Not done. Give sourceName for a past video.")).toBeUndefined();
    expect(personReason(undefined)).toBeUndefined();
    expect(personReason("Not done. No new clip of media 8e432e4d-f737-4183-a6b9-… is on track cb130d2f-6fe8-4280-92c8-d2efb61701d6 at 0s.")).toBeUndefined();
  });

  describe("prompt 24", () => {
    const finish = (id: string, session: string, text = "Done.") => {
      run(id, { kind: "started", agent: "Claude Code" });
      run(id, { kind: "session", sessionId: session });
      run(id, { kind: "end", ok: true, exitCode: 0, text });
    };
    const starts = () => sent.filter((message) => message.type === "run-start");
    beforeEach(() => {
      checkpoints.saved.length = 0;
      checkpoints.restored.length = 0;
      checkpoints.handEdits = 0;
      setBridge({ status: "paired", outdated: false, checked: true });
      sent.length = 0;
      usePanel.setState({ mode: "agent", cards: [], history: [], waiting: undefined, replacing: undefined, restart: "idle", cli: { type: "agent-cli", state: "ready", kind: "claude", name: "Claude Code" } });
    });

    it("checks the bridge before a run: an older one holds the message, which goes by itself once a fresh one pairs", () => {
      setBridge({ outdated: true });
      expect(usePanel.getState().send("Make a few storyboards")).toBe(true);
      expect(starts()).toHaveLength(0);
      expect(usePanel.getState().cards).toHaveLength(0);
      expect(usePanel.getState().waiting?.prompt).toBe("Make a few storyboards");
      // Restart asks the bridge to restart itself.
      usePanel.getState().restartBridge();
      expect(sent.at(-1)).toEqual({ type: "bridge-restart" });
      expect(usePanel.getState().restart).toBe("asked");
      // It went away and came back fresh: still being checked, then checked.
      setBridge({ status: "connecting", outdated: false, checked: false });
      setBridge({ status: "paired", checked: false });
      expect(starts()).toHaveLength(0);
      setBridge({ checked: true });
      expect(starts()).toHaveLength(1);
      expect(starts()[0].prompt).toBe("Make a few storyboards");
      expect(usePanel.getState().waiting).toBeUndefined();
      expect(usePanel.getState().cards[0].prompt).toBe("Make a few storyboards");
    });

    it("streams the reply as it is written; the words between steps go inside, the answer outside", () => {
      usePanel.getState().send("Plan it");
      const { id } = usePanel.getState().cards[0];
      run(id, { kind: "started", agent: "Claude Code" });
      run(id, { kind: "say-delta", text: "", fresh: true });
      run(id, { kind: "say-delta", text: "Looking at " });
      run(id, { kind: "say-delta", text: "your videos." });
      expect(card(id).streamed).toBe("Looking at your videos.");
      run(id, { kind: "say", text: "Looking at your videos." });
      expect(card(id).streamed).toBeUndefined();
      run(id, { kind: "step", id: "t1", tool: "read_past_videos", state: "running" });
      run(id, { kind: "step-end", id: "t1", ok: true });
      run(id, { kind: "step", id: "t2", tool: "offer_angles", state: "running" });
      run(id, { kind: "step-end", id: "t2", ok: true });
      run(id, { kind: "say", text: "Three angles are in the chat." });
      run(id, { kind: "end", ok: true, exitCode: 0, text: "Three angles are in the chat." });
      expect(card(id).result).toBe("Three angles are in the chat.");
      expect(card(id).notes).toEqual(["Looking at your videos."]);
      expect(summaryOf(card(id).steps)).toBe("Looked at your past videos and found angles");
    });

    it("every message is a checkpoint, and each turn forks its session", () => {
      usePanel.getState().send("One");
      const one = usePanel.getState().cards[0].id;
      finish(one, "s-1");
      usePanel.getState().send("Two");
      expect(starts().at(-1)).toMatchObject({ prompt: "Two", resume: "s-1", fork: true });
      expect(checkpoints.saved).toEqual([one, usePanel.getState().cards[1].id]);
    });

    it("Retry goes back to the checkpoint and runs the message again in place; the agent forgets the turns after", () => {
      usePanel.getState().send("Plan a video about Carl");
      const first = usePanel.getState().cards[0].id;
      finish(first, "s-1", "Three angles.");
      usePanel.getState().send("Angle 2");
      finish(usePanel.getState().cards[1].id, "s-2", "Wrote it.");
      usePanel.getState().send("Shorter hook");
      finish(usePanel.getState().cards[2].id, "s-3", "Shorter.");
      sent.length = 0;
      expect(usePanel.getState().retry(first)).toBe(true);
      const cards = usePanel.getState().cards;
      expect(cards).toHaveLength(1);
      expect(cards[0].prompt).toBe("Plan a video about Carl");
      expect(cards[0].id).not.toBe(first);
      // The first message: a fresh session, so nothing after it is remembered.
      expect(starts()).toHaveLength(1);
      expect(starts()[0].resume).toBeUndefined();
      expect(checkpoints.restored).toEqual([first]);
      expect(cards[0].branches?.map((version) => version.map((item) => item.prompt))).toEqual([["Plan a video about Carl", "Angle 2", "Shorter hook"], []]);
      expect(cards[0].branch).toBe(1);
      finish(cards[0].id, "s-4", "Three other angles.");
      // ‹ 1 / 2 ›: the old version comes back, with its replies and its state.
      expect(usePanel.getState().showVersion(cards[0].id, 0)).toBe(true);
      expect(usePanel.getState().cards.map((item) => item.result)).toEqual(["Three angles.", "Wrote it.", "Shorter."]);
      expect(usePanel.getState().cards[0].branch).toBe(0);
      expect(checkpoints.restored.at(-1)).toBe(`end:${first}`);
      // › 2 / 2: and back.
      const head = usePanel.getState().cards[0].id;
      expect(usePanel.getState().showVersion(head, 1)).toBe(true);
      expect(usePanel.getState().cards.map((item) => item.result)).toEqual(["Three other angles."]);
    });

    it("Edit sends new words in place, from the session of the message before (forked)", () => {
      usePanel.getState().send("Plan it");
      finish(usePanel.getState().cards[0].id, "s-1");
      usePanel.getState().send("Angle 1");
      const second = usePanel.getState().cards[1].id;
      finish(second, "s-2");
      sent.length = 0;
      expect(usePanel.getState().edit(second, "Angle 3")).toBe(true);
      expect(usePanel.getState().cards.map((item) => item.prompt)).toEqual(["Plan it", "Angle 3"]);
      expect(starts()[0]).toMatchObject({ prompt: "Angle 3", resume: "s-1", fork: true });
    });

    it("keeps the person's own edits when asked: no going back, the message still runs in place", () => {
      usePanel.getState().send("Plan it");
      const first = usePanel.getState().cards[0].id;
      finish(first, "s-1");
      checkpoints.handEdits = 2;
      expect(usePanel.getState().handEdits(first)).toBe(2);
      usePanel.getState().retry(first, { keep: true });
      expect(checkpoints.restored).toEqual([]);
      expect(usePanel.getState().cards).toHaveLength(1);
    });

    it("Continue carries a stopped run on in its own session", () => {
      usePanel.getState().send("Plan it");
      const { id } = usePanel.getState().cards[0];
      run(id, { kind: "started", agent: "Claude Code" });
      run(id, { kind: "session", sessionId: "s-9" });
      run(id, { kind: "end", ok: false, stopped: true, exitCode: null, text: "Stopped." });
      expect(card(id).result).toBeUndefined();
      sent.length = 0;
      expect(usePanel.getState().continueRun(id)).toBe(true);
      expect(starts()[0]).toMatchObject({ resume: "s-9", fork: true });
    });

    it("counts time the short way and sums up a reply in one line", () => {
      expect(shortElapsed(8_400)).toBe("8s");
      expect(shortElapsed(65_000)).toBe("1m 5s");
      expect(summaryOf([])).toBe("");
      const step = (did: string, state: "done" | "not-done" = "done") => ({ id: did, words: did, did, state });
      expect(summaryOf([step("Read the script"), step("Read the script"), step("Wrote the script"), step("Made a view", "not-done")])).toBe("Read the script and wrote the script");
      expect(summaryOf([step("Read about you"), step("Looked at your past videos"), step("Found angles"), step("Wrote the script"), step("Made a view")])).toBe("Read about you, looked at your past videos and 3 more");
    });
  });
});

describe("failedForThePerson (prompt 29)", () => {
  it("leaves out a step the agent got right on a later go, and keeps one it never did", async () => {
    const { failedForThePerson } = await import("./agent-panel");
    const failed = { id: "1", words: "Adding a clip", state: "not-done" as const, reason: "Not done. That clip is gone." };
    const right = { id: "2", words: "Adding a clip", state: "done" as const };
    expect(failedForThePerson([failed, right])).toEqual([]);
    expect(failedForThePerson([right, failed])).toEqual([failed]);
  });
});
