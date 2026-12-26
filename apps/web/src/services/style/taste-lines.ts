/**
 * Taste that sticks (prompt 31): what somebody meant by "too fast" or "less text", as one line the next cut follows.
 * "Always" is a style note like the others (Your style, What Cobble knows: read, edited and deleted there). "Just this
 * video" stays with the video, on this computer.
 */
import type { Project, TasteFor } from "@openreel/core";
import { useInspirationStore } from "../../stores/inspiration-store";
import { useStyleStore } from "../../stores/style-store";
import { addTasteNote, tasteNotes } from "../style-notes";

export type TasteKey = "slower" | "faster" | "less-text" | "no-text" | "calmer" | "no-push" | "more-broll" | "less-broll" | "no-broll";

/** Each correction as a line about the person, and what it changes. */
export const TASTE_LINES: Readonly<Record<TasteKey, { readonly text: string; readonly change: TasteFor; readonly against?: readonly TasteKey[] }>> = {
  slower: { text: "You like it slow: give me time to take each thing in.", change: { pace: 1.5, stillShot: 5.5 }, against: ["faster"] },
  faster: { text: "You like it quick: change the picture more often.", change: { stillShot: 2.8 }, against: ["slower"] },
  "less-text": { text: "You like little text on screen besides captions.", change: { graphicWords: 2 } },
  "no-text": { text: "You want no text on screen besides captions.", change: { noText: true, graphicWords: 0 } },
  calmer: { text: "You like calm pictures: few zooms, and small ones.", change: { stillShot: 5.5 } },
  "no-push": { text: "You want no zooms.", change: { noPush: true, stillShot: 7 } },
  "more-broll": { text: "You like a lot of B-roll.", change: { broll: 0.6, stillShot: 3 }, against: ["less-broll", "no-broll"] },
  "less-broll": { text: "You like to be on screen most of the time.", change: { broll: 0.15 }, against: ["more-broll", "no-broll"] },
  "no-broll": { text: "You want to be on screen the whole time.", change: { noBroll: true, broll: 0, stillShot: 6 }, against: ["more-broll", "less-broll"] },
};
export const isTasteKey = (value: unknown): value is TasteKey => typeof value === "string" && value in TASTE_LINES;

/* ---- Just this video ---- */

const HERE = "cobble-taste:";
export function tasteHere(projectId: string): TasteKey[] {
  try {
    const list = JSON.parse(localStorage.getItem(HERE + projectId) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter(isTasteKey) : [];
  } catch { return []; }
}
const without = (keys: readonly TasteKey[], key: TasteKey) => keys.filter((item) => item !== key && !TASTE_LINES[key].against?.includes(item));
export function setTasteHere(projectId: string, key: TasteKey): void {
  try { localStorage.setItem(HERE + projectId, JSON.stringify([...without(tasteHere(projectId), key), key])); } catch { /* Holds for this cut anyway: the edit was made. */ }
}

/* ---- Always ---- */

export function tasteAlways(): TasteKey[] {
  return tasteNotes().flatMap((note) => (isTasteKey(note.value) ? [note.value] : []));
}
/** Keep a correction for every video from now on. The one it contradicts goes. */
export function keepTaste(key: TasteKey, projectId: string): string {
  addTasteNote(key, TASTE_LINES[key].text, projectId, TASTE_LINES[key].against ?? []);
  return TASTE_LINES[key].text;
}

/** Measured or set by the person, so it beats Cobble's own numbers (rule 8). An assumed value does not. */
const REAL = new Set(["measured", "edited", "from-cut"]);

/** What this video is made and judged by: Cobble's numbers, the active style's own, what they always want, then what they said about this one. */
export function tasteForNow(project: Pick<Project, "id" | "videoPlan">): TasteFor {
  const { styles, activeId } = useStyleStore.getState();
  const style = styles.find((item) => item.id === activeId);
  const own: TasteFor = {
    ...(style && REAL.has(style.basis.cutsPerMinute) && style.values.cutsPerMinute > 0 ? { stillShot: shotFrom(style.values.cutsPerMinute) } : {}),
    ...(style && REAL.has(style.basis.brollShare) && style.values.brollShare !== null ? { broll: style.values.brollShare } : {}),
    ...reelTaste(project),
  };
  return [...tasteAlways(), ...tasteHere(project.id)].reduce<TasteFor>((all, key) => ({ ...all, ...TASTE_LINES[key].change }), own);
}

/** A studied reel's own rhythm, when the person took its pacing for this video ("Match its pacing"). */
function reelTaste(project: Pick<Project, "videoPlan">): TasteFor {
  const pacing = project.videoPlan?.pacing;
  // Nothing to change in the plan is not nothing to match: the shots still follow its rhythm.
  if (!pacing || (pacing.proposals.length && !pacing.proposals.some((item) => item.status === "accepted"))) return {};
  const card = useInspirationStore.getState().items.find((item) => item.id === pacing.reelId)?.card;
  return card ? { ...(card.cutsPerMinute > 0 ? { stillShot: shotFrom(card.cutsPerMinute, 2) } : {}), ...(card.broll === null ? {} : { broll: card.broll }) } : {};
}
/** An average says little about the longest: a cut that averages 2.5 s has shots of 4 in it. */
const shotFrom = (cutsPerMinute: number, least = 2.5) => Math.round(Math.min(20, Math.max(least, (60 / cutsPerMinute) * 1.6)) * 10) / 10;

/** For the agent: what was corrected, in the person's terms. */
export function tasteWords(projectId: string): string {
  const [always, here] = [tasteAlways(), tasteHere(projectId)];
  return [
    always.length ? `Always: ${always.map((key) => TASTE_LINES[key].text).join(" ")}` : "",
    here.length ? `Only this video: ${here.map((key) => TASTE_LINES[key].text).join(" ")}` : "",
  ].filter(Boolean).join(" ");
}
