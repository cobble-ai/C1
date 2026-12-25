/**
 * No script (prompt 29): Cobble's draft is every sentence it heard, once, in the order it was filmed. The person's own
 * Claude then puts it in a good order and leaves out what isn't part of the video, by itself, once. The first plan a
 * stranger saw opened on "Thank you." and missed two of the lines they cared about; one message to Claude put it right.
 */
import { lineCandidates, pickAttempt, splitSentences, type PlanLine } from "@openreel/core";
import { create } from "zustand";
import { bridgeBehind, usePanel } from "../agent-bridge/agent-panel";
import { getBridgeSnapshot } from "../agent-bridge/client";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { planAction, planState, runPlanActions } from "./plan-commands";
import { clipStates, matchClips } from "./plan-matching";

/** What the person sees as their message, in the chat this leaves behind. */
export const TIDY_ASK = "Put what I said in a good order.";
/** More sentences than this are sent as the longest and most different ones: a founder's shoot has a few dozen. */
const MOST_SENTENCES = 150;

const RULES = `Cobble drafted the video plan from everything that was said in the clips, in the order it was filmed. Turn it into the best short video those words allow, with one plan_set call, then stop. You have everything here: don't call plan_read or read transcripts first.
- Only what was really said, in the words it was said in. You may fix a stumble, a stray quote mark, or a word that was plainly misheard. Never write a new line, and never join half of one sentence to half of another.
- Every thing they say that adds something is in once. The same thing said twice is one line: take the go that says it best.
- Open on the line that makes a stranger stop: a fact, a number, a surprise. End on the line that closes it. In between, each line leads to the next.
- Leave out thanks, noises, what is said to whoever holds the camera, and half sentences.
- layout is face-close for every line. The first line's role is hook, the last one's is end, the others line.
Then reply with one plain sentence, at most 18 words: what it opens on, and what you left out, if anything.`;

/** What was said, clip by clip, for the agent. */
export function heardWords(clips: ReadonlyArray<{ name: string; words: ReadonlyArray<{ text: string; start: number; end: number }> }>): string {
  const lines = clips.map((clip) => ({ name: clip.name, said: [...new Set(splitSentences("", clip.words).map((sentence) => sentence.text))] })).filter((clip) => clip.said.length);
  let left = MOST_SENTENCES;
  return lines.map((clip) => {
    const said = clip.said.slice(0, Math.max(0, left));
    left -= said.length;
    return said.length ? `- ${clip.name}: ${said.map((text) => JSON.stringify(text)).join(" / ")}` : "";
  }).filter(Boolean).join("\n");
}

const clipsNow = () => {
  const { project } = useProjectStore.getState();
  return matchClips(clipStates(project.mediaLibrary.items, project.videoPlan, getSourceTranscriptStore().getState().entries), project.videoPlan);
};

/** The lines nobody says in any clip: what must not be in a plan made from the clips. */
export function notHeard(lines: readonly PlanLine[], clips = clipsNow()): string[] {
  const all = clips.map((clip) => ({ ...clip, kind: "talking" as const }));
  return lines.filter((line) => !pickAttempt(lineCandidates(line.text, all))).map((line) => line.id);
}

/** Videos whose draft was just made here and has not been put in order. Kept outside the screen, which can come and go. */
export const freshDrafts = new Set<string>();

interface TidyState { projectId: string; cardId: string | null; state: "idle" | "working" | "done"; said: string; before: PlanLine[] }
export const useTidy = create<TidyState>(() => ({ projectId: "", cardId: null, state: "idle", said: "", before: [] }));

/** Claude is there and free, on a bridge that is paired and up to date: a message held for later is one nobody follows. */
export const canTidy = (): boolean => getBridgeSnapshot().status === "paired" && !bridgeBehind() && usePanel.getState().cli?.state === "ready" && !usePanel.getState().running();

export function tidyDraft(): boolean {
  const { project } = useProjectStore.getState();
  const before = planState()?.plan.lines ?? [];
  const heard = heardWords(clipsNow().flatMap((clip) => (clip.words?.length ? [{ name: clip.name, words: clip.words }] : [])));
  if (!canTidy() || before.length < 2 || !heard) return false;
  const context = `${RULES}\n\nSaid in the clips, in filming order:\n${heard}\n\nCobble's draft:\n${before.map((line) => `- ${line.text}`).join("\n")}`;
  if (!usePanel.getState().send(TIDY_ASK, { resume: "", context })) return false;
  const cardId = usePanel.getState().running()?.id ?? null;
  if (!cardId) return false;
  useTidy.setState({ projectId: project.id, cardId, state: "working", said: "", before: [...before] });
  const stop = usePanel.subscribe((panel) => {
    const card = panel.cards.find((item) => item.id === cardId);
    if (card && (card.state === "starting" || card.state === "running")) return;
    stop();
    void finish(card?.state === "done" ? card.result ?? "" : "");
  });
  return true;
}

async function finish(said: string): Promise<void> {
  const { projectId, before } = useTidy.getState();
  if (useProjectStore.getState().project.id !== projectId) return useTidy.setState({ state: "idle" });
  const now = planState()?.plan.lines ?? [];
  const changed = now.length !== before.length || now.some((line, i) => line.text !== before[i].text);
  const invented = changed ? notHeard(now) : [];
  // A plan of things nobody said is worse than the plain draft: those lines go, and with none left the draft is back.
  if (invented.length && invented.length === now.length) await restoreDraft();
  else if (invented.length) await runPlanActions("Leave out lines nobody said", invented.map((lineId) => planAction("plan/removeLine", { lineId })));
  useTidy.setState({ state: changed && said ? "done" : "idle", said });
}

/** The person wants what they said as it was filmed, or starts the cut before Claude is done. */
export async function restoreDraft(): Promise<void> {
  const state = planState();
  const { before } = useTidy.getState();
  if (state && before.length) await runPlanActions("Back to the first draft", [planAction("plan/set", { plan: { ...state.plan, lines: before, updatedAt: Date.now() }, matches: [] })]);
  useTidy.setState({ state: "idle", said: "" });
}

export function stopTidy(): void {
  const { cardId, state } = useTidy.getState();
  if (state === "working" && cardId) usePanel.getState().stop(cardId);
  useTidy.setState({ state: "idle" });
}
