/**
 * The visual plan in the app (prompt 31): what is seen on every line, decided before the cut is made. The person's own
 * Claude proposes it from the shot log in one blind run; the checks in core send it back once, and what still can't be
 * built is left out. Without Claude the cut is only framed, and shows what the plan itself asked for.
 */
import { buildableVisuals, fitted, momentAt, planText, problemsText, readVisuals, visualsAgain, visualsKey, visualsText, withVisualPictures, type AskedVisuals, type AskFacts, type LineMatch, type PhraseWord, type Project, type ProjectVideoPlan, type SeenHead, type ShotLog, type TasteFor, type VisualPlan } from "@openreel/core";
import { create } from "zustand";
import { getSourceTranscriptStore } from "../../stores/source-transcript-store";
import { useProjectStore } from "../../stores/project-store";
import { tasteForNow, tasteWords } from "../style/taste-lines";
import { claudeHere, headsOver, isTalking, readyShots, shotLogs } from "./shot-log";

export type VisualState = NonNullable<ProjectVideoPlan["visuals"]>;

/** A line nobody has said yet: about this many words a second. */
const RATE = 2.7;

/** Each line's words with their seconds in its own clip; a guess at speaking pace where there is no clip. */
export function lineWords(state: ProjectVideoPlan): Record<string, PhraseWord[]> {
  const { entries } = getSourceTranscriptStore().getState();
  return Object.fromEntries(state.plan.lines.map((line) => {
    const span = state.matches.find((match) => match.lineId === line.id)?.speech;
    const heard = span ? (entries[span.mediaId]?.transcript?.words ?? []).filter((word) => word.end > span.sourceIn + 0.02 && word.start < span.sourceOut - 0.02) : [];
    if (heard.length) {
      // The cut takes the long pauses out, so they are out here too.
      let gone = heard[0].start;
      return [line.id, heard.map(({ text, start, end }, i) => {
        gone += i ? Math.max(0, start - heard[i - 1].end - 0.4) : 0;
        return { text, start: start - gone, end: end - gone };
      })];
    }
    return [line.id, line.text.split(/\s+/).filter(Boolean).map((text, i) => ({ text, start: i / RATE, end: (i + 0.9) / RATE }))];
  }));
}

/** Everything a visual plan is made from and checked against. */
export function visualFacts(project: Project, logs: Readonly<Record<string, ShotLog>> = shotLogs(project)): AskFacts | null {
  const state = project.videoPlan;
  if (!state?.plan.lines.length) return null;
  const talking = new Set(project.mediaLibrary.items.filter((media) => logs[media.id] && isTalking(media, project)).map((media) => media.id));
  const shots = Object.fromEntries(Object.entries(logs).map(([id, log]) => [id, talking.has(id) ? log : fitted(log, project.settings)]));
  const trouble = Object.fromEntries(state.matches.flatMap((match) => {
    const moment = match.speech && momentAt(shots[match.speech.mediaId], (match.speech.sourceIn + match.speech.sourceOut) / 2);
    return moment?.trouble?.length ? [[match.lineId, moment.trouble]] : [];
  }));
  const kept = Object.fromEntries(Object.entries(state.visuals?.lines ?? {}).filter(([id, visual]) => state.plan.lines.some((line) => line.id === id) && (visual.by === "person" || visual.pictures.some((part) => part.asked))));
  return { lines: state.plan.lines, words: lineWords(state), shots, talking, style: tasteForNow(project), trouble, taste: tasteWords(project.id), kept, suggested: Object.fromEntries((state.easyShots?.shots ?? []).map((shot) => [shot.lineId, shot.shot])), chosen: new Set(state.matches.filter((match) => match.pictureChosenBy === "person").map((match) => match.lineId)) };
}

export const useVisualRun = create<{ asking: boolean; spentMs: number; runs: number }>(() => ({ asking: false, spentMs: 0, runs: 0 }));
const answers = new Map<string, Promise<VisualState | null>>();
/** The first answer, while the second is being thought about: what the cut uses when the person has waited long enough. */
const soFar = new Map<string, VisualState>();

/** What Claude would show on each line. Asked once for the same script, clips and taste; null when it can't say. */
export function proposeVisuals(project: Project): Promise<VisualState | null> {
  const facts = visualFacts(project);
  // With nothing described there is nothing to choose by meaning.
  if (!facts || facts.style?.noBroll || !Object.values(facts.shots).some((log) => log.described)) return Promise.resolve(null);
  const key = `${project.id}:${visualsKey(facts)}`;
  const known = answers.get(key);
  if (known) return known;
  const work = propose(facts, (state) => soFar.set(key, state)).catch((error: unknown) => { console.warn("[cobble] no visual plan:", error); return null; }).finally(() => useVisualRun.setState({ asking: false }));
  answers.set(key, work);
  // An answer that never came is asked for again next time.
  void work.then((answer) => { if (!answer) answers.delete(key); });
  return work;
}

const stateOf = (asked: AskedVisuals, facts: AskFacts): VisualState => ({ key: visualsKey(facts), lines: { ...buildableVisuals(asked.plan, facts), ...facts.kept }, ...(asked.missing.length ? { missing: asked.missing } : {}) });

/**
 * The plan that is in the cut, thought about once more with what was measured in the finished picture. Null when there
 * is nobody to ask or the answer can't be read.
 */
export async function reviseVisuals(project: Project, problems: ReadonlyArray<{ lineId?: string; text: string }>): Promise<VisualState | null> {
  const facts = visualFacts(project), now = project.videoPlan?.visuals;
  if (!facts || !now || !problems.length || !(await claudeHere())) return null;
  const { askBlind } = await import("../../cut-review/first-watch-run");
  const from = performance.now();
  const answer = readVisuals(await askBlind("visuals", againText(facts, planText(now.lines, facts), problemsText(problems, facts), "The cut was made with your plan and measured. This is still wrong")).catch(() => ""), facts);
  useVisualRun.setState(({ spentMs, runs }) => ({ runs: runs + 1, spentMs: spentMs + performance.now() - from }));
  return answer && stateOf({ plan: answer.plan, missing: now.missing ?? answer.missing }, facts);
}
const againText = (facts: AskFacts, plan: string, problems: string, says = "Your first plan had these problems") =>
  `${visualsText(facts)}\n\n${says}:\n${problems}\n\nThe plan:\n${plan}\n\nAnswer again with the whole plan, these put right and the rest as it is. Where nothing fits, leave the face.`;

async function propose(facts: AskFacts, early: (state: VisualState) => void): Promise<VisualState | null> {
  if (!(await claudeHere())) return null;
  const { askBlind } = await import("../../cut-review/first-watch-run");
  const from = performance.now();
  useVisualRun.setState(({ runs }) => ({ asking: true, runs: runs + 1 }));
  const raw = await askBlind("visuals", visualsText(facts));
  const first = readVisuals(raw, facts);
  if (!first) return null;
  early(stateOf(first, facts));
  let best = first;
  const again = visualsAgain(first.plan, facts);
  if (again) {
    const second = readVisuals(await askBlind("visuals", againText(facts, planText(first.plan, facts), again)).catch(() => ""), facts);
    if (second && visualsAgain(second.plan, facts).split("\n").length <= again.split("\n").length) best = { plan: second.plan, missing: second.missing.length ? second.missing : first.missing };
  }
  useVisualRun.setState(({ spentMs }) => ({ spentMs: spentMs + performance.now() - from }));
  return stateOf(best, facts);
}

/* ---- For the cut builder ---- */

export interface Dress { readonly shots: Readonly<Record<string, ShotLog>>; readonly style: TasteFor; readonly seen: (mediaId: string, from: number, to: number) => SeenHead | undefined; readonly visuals: VisualPlan }
/** The person waits for this, so Claude gets this long and no longer. */
const PATIENCE_MS = 180_000;

/** What the cut is dressed with, looked up or asked for now. `lineId`: one line is rebuilt, so nobody is asked anything. */
export async function dressFor(project: Project, options: { lineId?: string; visuals?: VisualState } = {}): Promise<{ dress: Dress; matches: readonly LineMatch[]; visuals?: VisualState }> {
  const state = project.videoPlan!;
  const until = Date.now() + PATIENCE_MS;
  const left = () => Math.max(0, until - Date.now());
  const inTime = <T,>(work: Promise<T>): Promise<T | null> => Promise.race([work, new Promise<null>((resolve) => setTimeout(resolve, left(), null))]);
  const stored = state.visuals;
  let shots = options.lineId ? shotLogs(project) : await readyShots(project, { describe: false, waitMs: left() });
  let visuals = options.visuals ?? stored;
  const facts = visualFacts(project, shots);
  if (!options.lineId && !options.visuals && facts && stored?.key !== visualsKey(facts)) {
    shots = await readyShots(project, { describe: true, waitMs: left() });
    visuals = (await inTime(proposeVisuals(project))) ?? soFar.get(`${project.id}:${visualsKey(visualFacts(project, shots) ?? facts)}`) ?? (stored && { ...stored, lines: { ...facts.kept } });
  }
  const lines = state.matches.filter((match) => !options.lineId || match.lineId === options.lineId);
  const spans = lines.flatMap((match) => [match.speech, ...match.candidates.slice(0, 3)]).flatMap((span) => (span ? [{ mediaId: span.mediaId, from: span.sourceIn, to: span.sourceOut }] : []));
  const seen = await headsOver(project, spans);
  const matches = visuals && !options.lineId ? withVisualPictures(state.matches, state.plan.lines, visuals.lines, shots) : state.matches;
  return { matches, dress: { shots, style: tasteForNow(project), seen, visuals: visuals?.lines ?? {} }, ...(visuals && visuals !== stored ? { visuals } : {}) };
}

/* ---- Ahead of time ---- */

let ahead: ReturnType<typeof setTimeout> | undefined;
let count = 0;
/** The plan has stopped changing and its clips are known: the visual plan is made now, so making the cut doesn't wait for it. */
export function prepareVisuals(): void {
  clearTimeout(ahead);
  ahead = setTimeout(() => {
    const { project } = useProjectStore.getState();
    const state = project.videoPlan;
    if (!state || state.built || count >= 6) return;
    if (!state.matches.some((match) => match.speech)) return;
    count += 1;
    void proposeVisuals(project);
  }, 4000);
}
