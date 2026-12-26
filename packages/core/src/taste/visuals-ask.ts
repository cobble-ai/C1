/**
 * Asking for a visual plan (prompt 31): the script with the second each word is said at, the shot log and the person's
 * own taste in; the answer read, checked and turned back into ids. Pure: whoever is asked is the app's business.
 */
import { normaliseText } from "../video-plan/plan-match-normalise";
import { PICTURE_LAYOUTS, type LineMatch, type PlanLine } from "../video-plan/plan-types";
import { SHOT_SIZES, type ShotSize } from "./framing";
import { TASTE } from "./rules";
import { goodUntil, logText, type ShotLog } from "./shot-log";
import { checkVisuals, type LineVisual, type MissingPicture, type VisualFacts, type VisualPlan } from "./visuals";

export interface AskFacts extends VisualFacts {
  /** What the person said they like, in their terms. */
  readonly taste?: string;
  /** The first cut or a later one of the same video: what is already decided for some lines. */
  readonly kept?: VisualPlan;
  /** What Cobble suggested to film for a line, which may well be among the clips. */
  readonly suggested?: Readonly<Record<string, string>>;
  /** Lines whose picture the person picked themselves. */
  readonly chosen?: ReadonlySet<string>;
}

/** Short names for ids, so they are copied right. */
const names = (facts: AskFacts) => ({
  lines: new Map(facts.lines.map((line, i) => [line.id, `l${i + 1}`])),
  clips: new Map(Object.keys(facts.shots).map((id, i) => [id, `c${i + 1}`])),
});
const r1 = (value: number) => Math.round(value * 10) / 10;

export function visualsText(facts: AskFacts): string {
  const { lines, clips } = names(facts);
  let at = 0;
  const script = facts.lines.map((line) => {
    const words = facts.words[line.id] ?? [];
    const first = words[0]?.start ?? 0;
    const said = words.map((word) => `${word.text}@${r1(at + word.start - first)}`).join(" ");
    at += words.length ? words[words.length - 1].end - first : 0;
    const extra = [
      !PICTURE_LAYOUTS.has(line.layout) ? "" : facts.chosen?.has(line.id) ? "they picked its picture themselves: give it none" : `must show a picture on all its words${line.layout === "face-top-screen-bottom" ? ", under the speaker" : ""}: give it one, or two or three one after the other when the line is longer than 4 seconds, each on its own words`,
      line.shotNote ? `their note for the shot: ${line.shotNote}` : "",
      facts.suggested?.[line.id] ? `a shot they were asked to film for it, if it is in the footage: ${facts.suggested[line.id]}` : "",
      facts.trouble?.[line.id]?.length ? `the speaker's own shot is TROUBLE: ${facts.trouble[line.id].join(", ")}` : "",
      facts.kept?.[line.id] ? `already decided: ${facts.kept[line.id].pictures.map((part) => `${clips.get(part.mediaId) ?? "a clip"} on “${part.words}”`).join(", ") || "the face"}` : "",
    ].filter(Boolean).join("; ");
    return `${lines.get(line.id)}: ${line.text.trim()}\n  said: ${said || "not filmed yet"}${extra ? `\n  ${extra}` : ""}`;
  });
  const { style = {} } = facts;
  const wants = [
    facts.taste ?? "",
    style.noBroll ? "They want to be on screen the whole time: no pictures at all." : style.broll !== undefined ? `Pictures cover about ${Math.round(style.broll * 100)}% of the video.` : "",
    !style.noBroll && style.broll !== undefined && style.broll < TASTE.broll.least ? "Where the speaker can't be seen and a line needs a picture, take one for the whole line, with them in it." : "",
    !style.noBroll && style.broll !== undefined && style.broll >= TASTE.broll.most ? "Show things more than the speaker: hands, screens, places, on every line that has a fitting one." : "",
    style.stillShot !== undefined && style.stillShot < TASTE.stillShot ? `The picture changes about every ${r1(Math.max(TASTE.brollSeconds, style.stillShot * 0.7))} seconds, so a long line gets two or three different ones.` : "",
    style.noPush ? "No push on any line." : "",
  ].filter(Boolean).join(" ");
  const log = Object.values(facts.shots).map((item) => logText({ ...item, mediaId: clips.get(item.mediaId)! }, facts.talking.has(item.mediaId) ? "(talking to the camera)" : "", facts.talking.has(item.mediaId)));
  return [
    `The script, ${r1(at)} seconds in all. After each word is the second it is said at.`, ...script,
    ...(wants ? ["", `What this person likes: ${wants}`] : []),
    "", "The footage:", ...log,
  ].join("\n");
}

/** A visual plan in the form it is asked for, with the short names. */
export function planText(plan: VisualPlan, facts: AskFacts): string {
  const { lines, clips } = names(facts);
  return JSON.stringify({ lines: facts.lines.flatMap((line) => (plan[line.id] ? [{ line: lines.get(line.id), pictures: plan[line.id].pictures.map((part) => ({ words: part.words, clip: clips.get(part.mediaId), at: r1(part.at) })), ...(plan[line.id].framing ? { framing: plan[line.id].framing } : {}), ...(plan[line.id].push ? { push: true } : {}), ...(plan[line.id].held ? { held: true } : {}) }] : [])) });
}

export interface AskedVisuals { readonly plan: VisualPlan; readonly missing: readonly MissingPicture[] }

/** The answer, in real ids. Anything that isn't one of the lines or clips is left out. Null when it can't be read. */
export function readVisuals(raw: string, facts: AskFacts): AskedVisuals | null {
  const { lines, clips } = names(facts);
  const back = (map: ReadonlyMap<string, string>, name: unknown) => { const key = String(name ?? "").trim().toLowerCase(); return [...map].find(([id, short]) => short === key || id.toLowerCase() === key)?.[0]; };
  let parsed: { lines?: unknown; missing?: unknown };
  try { parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as typeof parsed; } catch { return null; }
  if (!Array.isArray(parsed.lines)) return null;
  const plan: Record<string, LineVisual> = {};
  for (const item of parsed.lines as Array<Record<string, unknown>>) {
    const lineId = back(lines, item?.line);
    if (!lineId) continue;
    const pictures = (Array.isArray(item.pictures) ? item.pictures as Array<Record<string, unknown>> : []).flatMap((part) => {
      const mediaId = back(clips, part?.clip);
      const at = Number(part?.at);
      return mediaId && typeof part.words === "string" && part.words.trim() ? [{ words: part.words.trim(), mediaId, at: Number.isFinite(at) && at > 0 ? at : 0, ...(typeof part.why === "string" && part.why.trim() ? { why: part.why.trim().slice(0, 160) } : {}) }] : [];
    });
    plan[lineId] = { pictures: pictures.slice(0, 3), by: "claude", ...(SHOT_SIZES.includes(item.framing as ShotSize) ? { framing: item.framing as ShotSize } : {}), ...(item.push === true ? { push: true } : {}), ...(item.held === true ? { held: true } : {}) };
  }
  const missing = (Array.isArray(parsed.missing) ? parsed.missing as Array<Record<string, unknown>> : []).flatMap((item): MissingPicture[] => {
    const lineId = back(lines, item?.line);
    const what = typeof item?.what === "string" ? item.what.trim().replace(/[.?!]+$/, "") : "";
    return lineId && what && what.length <= 60 ? [{ lineId, what, kind: item.kind === "screen" ? "screen" : "clip", ...(typeof item.words === "string" && item.words.trim() ? { words: item.words.trim() } : {}) }] : [];
  }).slice(0, 2);
  // At most two pushes: the ones on the lines that matter, not everywhere.
  let pushes = 0;
  for (const line of facts.lines) if (plan[line.id]?.push && (pushes += 1) > 2) plan[line.id] = { ...plan[line.id], push: undefined };
  return { plan, missing };
}

/**
 * A line laid out with a picture gets the one the visual plan chose by what it shows, unless the person picked one.
 * The matcher only knows words, and nobody says "blackboard" in a silent clip.
 */
export function withVisualPictures(matches: readonly LineMatch[], lines: readonly PlanLine[], visuals: VisualPlan, shots: Readonly<Record<string, ShotLog>>): LineMatch[] {
  const layouts = new Map(lines.map((line) => [line.id, line.layout]));
  return matches.map((match) => {
    const part = visuals[match.lineId]?.pictures[0];
    const log = part && shots[part.mediaId];
    if (!part || !log || match.pictureChosenBy === "person" || !PICTURE_LAYOUTS.has(layouts.get(match.lineId)!)) return match;
    const end = log.still ? part.at + 60 : Math.max(Math.min(log.seconds, part.at + 1), goodUntil(log, part.at));
    return { ...match, picture: { mediaId: part.mediaId, sourceIn: part.at, sourceOut: end, score: 1 }, pictureStatus: "matched", ...(match.speech || match.candidates.length ? {} : { status: "matched" as const, confidence: 1 }) };
  });
}

/** What to say when the first answer can't be built or shows too little. Empty when it is fine. */
export function visualsAgain(plan: VisualPlan, facts: AskFacts): string {
  const { lines } = names(facts);
  const problems = checkVisuals(plan, facts).filter((problem) => problem.stops || problem.kind === "little" || problem.kind === "much" || problem.kind === "twice" || problem.kind === "unseen" || problem.kind === "bare" || problem.kind === "tight" || (problem.kind === "still" && facts.style?.stillShot !== undefined && facts.style.stillShot < TASTE.stillShot));
  return problems.map((problem) => `- ${problem.lineId ? `${lines.get(problem.lineId)}: ` : ""}${problem.text.replace(/^Line \d+: /, "")}`).join("\n");
}

/** What was measured wrong in the finished picture, by line, with the short names. */
export const problemsText = (problems: ReadonlyArray<{ readonly lineId?: string; readonly text: string }>, facts: AskFacts): string =>
  problems.map((problem) => `- ${problem.lineId ? `${names(facts).lines.get(problem.lineId) ?? "one line"}: ` : ""}${problem.text}`).join("\n");

/** What a visual plan was made for: another script, other clips or another taste, and it is made again. */
export const visualsKey = (facts: Pick<AskFacts, "lines" | "shots" | "style">): string =>
  JSON.stringify([facts.lines.map((line) => [line.id, normaliseText(line.text).join(" "), line.layout, line.shotNote ?? ""]), Object.keys(facts.shots).sort(), facts.style ?? {}, TASTE.broll.good]);
