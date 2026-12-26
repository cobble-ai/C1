/**
 * Cobble looks at its own cut before the person has to (prompt 31). After an agent changed the video, and after a cut
 * was made from the plan, the look is measured in code. What the change itself got wrong goes back to whoever made it,
 * twice at most; then it is the person's to judge. What was wrong before, or was asked for, is left alone.
 */
import { fewer, insideVideo, PLAN_LINE_META_KEY, type Clip, type Finding, type Project } from "@openreel/core";
import { usePanel, type RunCard } from "../agent-bridge/agent-panel";
import { useProjectStore } from "../stores/project-store";
import { useVersions } from "../stores/versions-store";
import { cutStamp } from "./anchors";
import { measureLook } from "./look";
import { contentSeconds } from "./sound";

export const ROUNDS = 2;
export interface Span { readonly start: number; readonly end: number }

type Things = ReadonlyMap<string, Span & { look: string }>;
/** Everything that is seen, by id: where it is and how it looks. Taken down at the time: an edit changes the same project, so keeping the project keeps nothing. */
export function seenThings(project: Project): Things {
  const out = new Map<string, Span & { look: string }>();
  const put = (id: string, start: number, seconds: number, look: unknown) => out.set(id, { start, end: start + seconds, look: JSON.stringify(look) });
  for (const track of project.timeline.tracks) if (track.type !== "audio") for (const clip of track.clips) put(clip.id, clip.startTime, clip.duration, [clip.mediaId, clip.inPoint, clip.outPoint, clip.transform, clip.keyframes ?? [], clip.effects ?? []]);
  for (const clip of project.textClips ?? []) put(clip.id, clip.startTime, clip.duration, [clip.text, clip.style, clip.transform]);
  for (const overlay of project.codeOverlays ?? []) put(overlay.id, overlay.start, overlay.duration, [overlay.params ?? {}, (overlay as { code?: string }).code ?? ""]);
  return out;
}

/** The stretches of the video that don't look the way they did. */
export function changedSpans(before: Project | Things, after: Project): Span[] {
  const [old, now] = ["timeline" in before ? seenThings(before) : before, seenThings(after)];
  const spans: Span[] = [];
  for (const [id, thing] of now) {
    const was = old.get(id);
    if (!was || was.look !== thing.look || Math.abs(was.end - was.start - (thing.end - thing.start)) > 0.05) spans.push({ start: thing.start, end: thing.end });
  }
  return spans.sort((a, b) => a.start - b.start).reduce<Span[]>((all, span) => {
    const last = all[all.length - 1];
    if (last && span.start <= last.end + 0.05) all[all.length - 1] = { start: last.start, end: Math.max(last.end, span.end) };
    else all.push(span);
    return all;
  }, []);
}

/** Whether only words and graphics were changed. Then the pictures under them are nobody's business. */
export function onlyWords(before: Project | Things, after: Project): boolean {
  const old = "timeline" in before ? seenThings(before) : before;
  const clips = new Set(after.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
  return ![...seenThings(after)].some(([id, thing]) => clips.has(id) && old.get(id)?.look !== thing.look);
}
/** What is about a title, a graphic or a caption, not about the picture. */
const ABOUT_WORDS = /^(made-|taste-(captions-under|chart|early|graphic-words|short|title-differs|two-texts|unsafe)$)/;
export const aboutWords = (finding: Pick<Finding, "kind">): boolean => ABOUT_WORDS.test(finding.kind);

/** What is wrong inside what changed. What is said about the whole video counts only when most of it is new. */
export function causedBy(findings: readonly Finding[], spans: readonly Span[], seconds: number): Finding[] {
  const share = spans.reduce((sum, span) => sum + Math.min(seconds, span.end) - Math.min(seconds, span.start), 0) / Math.max(0.001, seconds);
  return findings.filter((finding) => {
    if (finding.end === undefined && finding.at === 0) return share > 0.6;
    const end = finding.end ?? finding.at + 0.2;
    return spans.some((span) => Math.min(end, span.end) - Math.max(finding.at, span.start) > 0.05);
  });
}

/* ---- After the agent worked ---- */

const measured = new Map<string, string>();
const stampOf = (project: Project) => cutStamp(project, "viewer");
/** The agent was told these already: the same cut isn't measured twice. */
export function noteMeasured(project: Project, _findings: readonly Finding[]): void { measured.set(project.id, stampOf(project)); }

/** What Cobble says to the agent. The person sees one line of their own instead. */
export function lookAgain(findings: readonly Finding[]): string {
  return [
    "Cobble measured the cut after your change. This came out wrong:",
    ...findings.map((finding) => `- ${Math.round(finding.at * 100) / 100}${finding.end === undefined ? "" : `–${Math.round(finding.end * 100) / 100}`} s: ${finding.text}${finding.detail ? ` (${finding.detail})` : ""}`),
    "Put right only these, with the smallest change that does it, and nothing else. If the person asked for exactly this, leave it as they asked. If the footage has nothing better, leave it and say so in a few words. Then say in one short sentence what is different now.",
  ].join("\n");
}

let installed = false;
let busy = false;
/** Whether a second look is being taken right now: tests wait for it. */
export const looking = (): boolean => busy;

const before = new Map<string, { projectId: string; things: Things }>();
/** Follows the chat: each run that changed the picture is looked at when it ends. */
export function installAutoLook(): void {
  if (installed) return;
  installed = true;
  usePanel.subscribe((state, previous) => {
    if (state.cards === previous.cards) return;
    for (const card of state.cards) {
      const was = previous.cards.find((item) => item.id === card.id);
      const live = card.state === "starting" || card.state === "running";
      if (live && !was) { const { project } = useProjectStore.getState(); before.set(card.id, { projectId: project.id, things: seenThings(project) }); }
      if (!live && was && (was.state === "starting" || was.state === "running")) {
        const start = before.get(card.id);
        before.delete(card.id);
        if (start && card.state === "done" && card.mode === "agent" && !card.untouched && (card.edits ?? 0) > (card.scriptEdits ?? 0)) void lookAfter(card, start);
      }
    }
  });
}

async function lookAfter(card: RunCard, start: { projectId: string; things: Things }): Promise<void> {
  const project = useProjectStore.getState().project;
  const seconds = contentSeconds(project);
  if (project.id !== start.projectId || card.versionId !== useVersions.getState().set.currentId || !(seconds > 0) || measured.get(project.id) === stampOf(project)) return;
  // The rounds since the person last said something.
  const { cards } = usePanel.getState();
  let rounds = 0;
  for (let i = cards.findIndex((item) => item.id === card.id); i >= 0 && cards[i].auto; i -= 1) rounds += 1;
  if (rounds >= ROUNDS) return;
  const spans = changedSpans(start.things, project);
  if (!spans.length) return;
  const words = onlyWords(start.things, project);
  busy = true;
  try {
    const look = await measureLook(project);
    const findings = fewer(causedBy([...look.findings, ...look.made].filter((finding) => insideVideo(finding, seconds) && (!words || aboutWords(finding))), spans, seconds)).slice(0, 6);
    noteMeasured(project, findings);
    // Somebody went on working, or asked for the next thing: that comes first.
    const now = usePanel.getState();
    if (!findings.length || now.running() || now.waiting || now.cards[now.cards.length - 1]?.id !== card.id || stampOf(useProjectStore.getState().project) !== stampOf(project)) return;
    now.send("Put it right.", { context: lookAgain(findings), auto: true });
  } catch (error) {
    console.warn("[cobble] the cut was not looked at again:", error);
  } finally {
    busy = false;
  }
}

/* ---- After a cut was made from the plan ---- */

/** What a better choice of pictures can put right. A title or a caption is somebody else's. */
const PICTURE_KINDS = /^(face-|dark|still-shot|alike|talking-under|broll-|picture-early)/;
export interface LineProblem { readonly lineId?: string; readonly text: string }

/** What is wrong with the pictures of a cut, on which line. */
export async function pictureProblems(project: Project): Promise<LineProblem[]> {
  const look = await measureLook(project);
  const seconds = contentSeconds(project);
  noteMeasured(project, look.findings);
  const clips = project.timeline.tracks.flatMap((track): Clip[] => (track.type === "audio" ? [] : track.clips));
  const lineAt = (time: number) => clips.find((clip) => clip.metadata?.[PLAN_LINE_META_KEY] && clip.startTime <= time + 0.01 && clip.startTime + clip.duration > time + 0.01)?.metadata?.[PLAN_LINE_META_KEY] as string | undefined;
  return look.findings.filter((finding) => PICTURE_KINDS.test(finding.kind.replace(/^taste-/, "")) && insideVideo(finding, seconds)).map((finding) => {
    const lineId = finding.end === undefined && finding.at === 0 ? undefined : lineAt(finding.at + 0.05);
    return { ...(lineId ? { lineId } : {}), text: `${finding.text}${finding.detail ? ` (${finding.detail})` : ""}` };
  });
}
