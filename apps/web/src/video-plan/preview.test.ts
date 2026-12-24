import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyPlanState, emptyVideoPlan, makePlanLine } from "@openreel/core";

vi.mock("idb-keyval", () => {
  const store = new Map<string, unknown>();
  return { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, v), del: async (k: string) => void store.delete(k) };
});

import { useProjectStore } from "../stores/project-store";
import { useInspirationStore } from "../stores/inspiration-store";
import { planAction, runPlanActions } from "./plan-commands";
import { currentPlaceholderTimeline, moveCard, openPreview, radioAudio, saveRadioLine, setVoiceOver, unreadLines } from "./preview";
import { acceptProposal, comparableReels, declineProposal, openCompare, proposePacing } from "./pacing";
import { previewOfferContext, usePreviewOffers } from "./preview-ui";
import { useScriptView } from "./script-view-store";
import { wavBytes } from "./voice-over";

const lines = () => [
  makePlanLine({ role: "hook", text: "Sixteen days, shipped" }, "a"),
  makePlanLine({ text: "I cut accounts and pricing and every setting nobody used", layout: "face-close" }, "b"),
  makePlanLine({ text: "Then I deleted the folder", layout: "screen-only", shotNote: "deleting the folder" }, "c"),
  makePlanLine({ role: "end", text: "What would you cut", layout: "face-close" }, "d"),
];

beforeEach(async () => {
  useProjectStore.setState({ hasOpenProject: true });
  const { videoPlan: _v, ...project } = useProjectStore.getState().project;
  useProjectStore.setState({ project: project as never });
  useScriptView.setState({ tab: "script" });
  usePreviewOffers.setState({ offered: [] });
  useInspirationStore.setState({ items: [] });
  await runPlanActions("Test plan", [planAction("plan/set", { plan: emptyPlanState({ ...emptyVideoPlan("written"), lines: lines() }).plan, matches: [] })]);
});

const plan = () => useProjectStore.getState().project.videoPlan!;

describe("See it as a video (prompt 23)", () => {
  it("opens the video tab and remembers the plan has a placeholder timeline", async () => {
    await openPreview();
    expect(useScriptView.getState().tab).toBe("video");
    expect(plan().preview?.at).toBeGreaterThan(0);
  });

  it("moving a card moves the line in the plan, as one undo step", async () => {
    expect(await moveCard(3, 1)).toBe(true);
    expect(plan().plan.lines.map((l) => l.id)).toEqual(["a", "d", "b", "c"]);
    expect(currentPlaceholderTimeline().cards.map((c) => c.lineId)).toEqual(["a", "d", "b", "c"]);
    await useProjectStore.getState().undo();
    expect(plan().plan.lines.map((l) => l.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("a recorded line sets its card's length; changing the line's words makes it an estimate again", async () => {
    const before = currentPlaceholderTimeline().cards[1];
    expect(before.timing).toBe("estimate");
    await saveRadioLine({ lineId: "b", audio: new Blob(["x"]), seconds: 2.2, by: "person" });
    const after = currentPlaceholderTimeline().cards[1];
    expect(after).toMatchObject({ timing: "spoken", seconds: 2.5 });
    expect(await radioAudio("b")).toBeInstanceOf(Blob);
    expect(unreadLines(currentPlaceholderTimeline())).toEqual(["a", "c", "d"]);
    await runPlanActions("Edit", [planAction("plan/updateLine", { lineId: "b", patch: { text: "I cut accounts" } })]);
    expect(currentPlaceholderTimeline().cards[1]).toMatchObject({ timing: "estimate", stale: true });
  });

  it("voice-over only when chosen; the radio edit is never in the media library by itself", async () => {
    await saveRadioLine({ lineId: "b", audio: new Blob(["x"]), seconds: 2, by: "voice", voice: "Daniel" });
    expect(useProjectStore.getState().project.mediaLibrary.items.some((m) => /read-through/i.test(m.name))).toBe(false);
    expect(plan().voiceOver).toBeUndefined();
    await setVoiceOver(true);
    expect(plan().voiceOver).toBe(true);
    await setVoiceOver(false);
    expect(plan().voiceOver).toBeUndefined();
  });

  it("offers the video once after shots, and not when it was already seen", async () => {
    const id = useProjectStore.getState().project.id;
    expect(previewOfferContext(id, "script")).toBe("");
    expect(previewOfferContext(id, "shots")).toContain("Want to see it as a video before you film?");
    expect(previewOfferContext(id, "shots")).toBe("");
    usePreviewOffers.setState({ offered: [] });
    await openPreview();
    expect(previewOfferContext(id, "shots")).toBe("");
  });

  it("writes a playable WAV header for the voice-over", async () => {
    const bytes = new Uint8Array(wavBytes(new Float32Array([0, 0.5, -0.5]), 48_000));
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(bytes.length).toBe(44 + 6);
  });
});

describe("Match its pacing (prompt 23)", () => {
  const studied = () => {
    const item = useInspirationStore.getState().addStudied({ platform: "instagram", code: "C1", url: "https://www.instagram.com/reel/C1/", handle: "someone", name: "A reel", views: null, likes: null, comments: null, postedAt: null, thumb: "", cutTimes: [1.5, 3, 4.5, 6, 7.5, 9, 10.5] });
    useInspirationStore.getState().setStudied(item.id, { transcript: "Nobody tells you this but the first hire is the hardest one. Here is why." });
    useInspirationStore.setState({ items: useInspirationStore.getState().items.map((i) => (i.id === item.id ? { ...i, status: "ready" as const, card: { lengthSeconds: 12, hookLine: "Nobody tells you this" } as never } : i)) });
    return item.id;
  };

  it("compares, proposes, and changes the plan only for the one accepted", async () => {
    const reelId = studied();
    expect(comparableReels().map((r) => r.id)).toEqual([reelId]);
    expect(openCompare()).toBe(reelId);
    const made = await proposePacing(reelId, [
      { title: "Put the end line before Line 2", why: "Their payoff lands at 0:09 of 0:12; yours at 0:10 of 0:12.", change: { kind: "reorder", lineIds: ["a", "b", "d", "c"] } },
      { title: "Cut to B-roll over Line 1", why: "Theirs cuts every 1.5 s, yours every 3 s.", change: { kind: "layout", lineId: "b", layout: "broll-over-voice", shotNote: "B-roll" } },
      { title: "Shorten Line 1", why: "Their hook ends at 1.5 s, yours at 2 s.", change: { kind: "text", lineId: "b", text: "I cut accounts and pricing" } },
    ]);
    expect(made.ok).toBe(true);
    expect(plan().plan.lines.map((l) => l.id)).toEqual(["a", "b", "c", "d"]);
    const ids = plan().pacing!.proposals.map((p) => p.id);
    expect((await acceptProposal(ids[1])).ok).toBe(true);
    await declineProposal(ids[0]);
    expect(plan().plan.lines.find((l) => l.id === "b")?.layout).toBe("broll-over-voice");
    expect(plan().plan.lines.map((l) => l.id)).toEqual(["a", "b", "c", "d"]);
    expect(plan().pacing!.proposals.map((p) => p.status)).toEqual(["declined", "accepted", "open"]);
    expect((await acceptProposal(ids[1])).ok).toBe(false);
  });

  it("refuses a proposal that quotes the estimate of a line that was read out since (prompt 25)", async () => {
    const reelId = studied();
    const guess = Math.round(currentPlaceholderTimeline().cards[1].seconds * 10) / 10;
    await saveRadioLine({ lineId: "b", audio: new Blob(["x"]), seconds: 7.2, by: "voice", voice: "Daniel" });
    const change = { kind: "layout", lineId: "b", layout: "broll-over-voice" } as const;
    const old = await proposePacing(reelId, [{ title: "Cut to B-roll", why: `Theirs cuts every 1.5 s; Line 1 runs about ${guess} s.`, change }]);
    expect(!old.ok && old.error).toMatch(/Line 1 is 7\.5 s/);
    expect((await proposePacing(reelId, [{ title: "Cut to B-roll", why: "Theirs cuts every 1.5 s; Line 1 runs 7.5 s.", change }])).ok).toBe(true);
  });

  it("refuses a proposal that copies the reel's words, and one without its numbers", async () => {
    const reelId = studied();
    const copied = await proposePacing(reelId, [{ title: "New hook", why: "Theirs hooks in 1.5 s.", change: { kind: "text", lineId: "a", text: "the first hire is the hardest one" } }]);
    expect(copied.ok).toBe(false);
    expect(!copied.ok && copied.error).toMatch(/repeats the reel's words/);
    const noWhy = await proposePacing(reelId, [{ title: "Move it", why: " ", change: { kind: "reorder", lineIds: ["a", "b", "c", "d"] } }]);
    expect(noWhy.ok).toBe(false);
  });
});
