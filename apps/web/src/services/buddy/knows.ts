/**
 * Everything Cobble knows about the person in one list (prompt 26): what they said, their preferences (with the style
 * notes of prompt 21), the videos they made and the creators they saved. The Settings screen, the "What Cobble knows"
 * view, memory_read and the summary every Plan run starts with all read it from here, so they never disagree.
 */
import type { ProjectVideoPlan } from "@openreel/core";
import { autoSaveManager } from "../auto-save";
import { allExports, allJourneys, type Journey } from "../journey";
import { postedMarks } from "../posted";
import { listProjects } from "../projects";
import { allStyleNotes, deleteStyleNote, editStyleNote, forgetStyleNotes } from "../style-notes";
import { useProjectStore } from "../../stores/project-store";
import { useProfileStore } from "../../stores/profile-store";
import { useInspirationStore } from "../../stores/inspiration-store";
import { useTrialStore, verdictsOf } from "../../stores/trial-store";
import { creatorReels, creatorsNow, forgetBuddy, othersNow, removeCreator, useBuddy } from "./buddy-api";
import { dropIdeasFrom, forgetIdeas, type Known } from "./ideas";
import { deleteLine, editLine, forgetMemory, memoryLine, memoryLines, noteVideo, restoreLine, videoNotes } from "./memory";
import { forgetTheirWords } from "./their-words";

export type KnownKind = "life" | "preference" | "video" | "creator";
export interface KnownLine {
  /** m-… a memory line, note:… a style note, video:… a project, creator:… a handle. */
  id: string;
  kind: KnownKind;
  text: string;
  at: number;
  /** The chat it came from (its video's name), when there is one. */
  from?: string;
  where: "chat" | "answer" | "idea" | "you" | "cuts" | "project" | "saved";
  /** Their exact words, when the line says it another way. */
  said?: string;
  /** The tiny question it answers. */
  question?: string;
}

export interface VideoMade { id: string; name: string; at: number; angle?: string; format?: string; hook?: string; posted?: string; numbers?: string }

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
let videos: VideoMade[] = [];

/** The videos they finished (exported, or marked as posted), newest first. Read fresh from the projects. */
export async function videosMade(limit = 12): Promise<VideoMade[]> {
  const journeys = allJourneys();
  const exported = new Map<string, number>();
  for (const record of allExports(journeys)) exported.set(record.projectId, Math.max(exported.get(record.projectId) ?? 0, record.at));
  const posted = new Map(postedMarks().map((mark) => [mark.projectId, mark.day]));
  const open = useProjectStore.getState().project;
  const made = (await listProjects()).filter((project) => exported.has(project.id) || posted.has(project.id)).slice(0, limit);
  const trials = useTrialStore.getState().sets;
  videos = await Promise.all(made.map(async (project) => {
    let plan: ProjectVideoPlan["plan"] | undefined;
    if (project.id === open.id) plan = open.videoPlan?.plan;
    else {
      try {
        const record = await autoSaveManager.latestRecord(project.id);
        plan = record ? (JSON.parse(record.data) as { videoPlan?: ProjectVideoPlan }).videoPlan?.plan : undefined;
      } catch { /* its name is enough */ }
    }
    const hook = plan?.brief?.hook?.text || plan?.lines?.find((line) => line.role === "hook")?.text;
    const numbers = trials.filter((trial) => trial.projectId === project.id).flatMap((trial) => verdictsOf(trial)).filter((verdict) => verdict.winner).map((verdict) => verdict.sentence).join(" ");
    return {
      id: project.id, name: project.name, at: exported.get(project.id) ?? project.editedAt,
      ...(plan?.brief?.angle ? { angle: plan.brief.angle.text } : {}), ...(plan?.brief?.format ? { format: plan.brief.format.text } : {}),
      ...(hook ? { hook } : {}), ...(posted.get(project.id) ? { posted: posted.get(project.id) } : {}), ...(numbers ? { numbers } : {}),
    };
  }));
  videos.sort((a, b) => b.at - a.at);
  return videos;
}

/** The last video finished, without reading any project (for the nudge). */
export function lastVideoMade(journeys: Record<string, Journey> = allJourneys()): { id: string; at: number } | undefined {
  const [last] = allExports(journeys);
  const hidden = videoNotes();
  return last && !hidden[last.projectId]?.hidden ? { id: last.projectId, at: last.at } : undefined;
}

const videoText = (video: VideoMade): string => videoNotes()[video.id]?.text
  ?? [video.name, video.format && `format: ${video.format}`, video.angle && `angle: ${video.angle}`, video.hook && `hook: “${video.hook}”`, video.posted ? `posted ${video.posted}` : "", video.numbers].filter(Boolean).join(" · ");

/** What to call a posted reel: the start of its caption, or its date. */
export const reelName = (reel: { caption: string; postedAt: number | null }): string =>
  reel.caption.split(/\n/)[0].trim().split(/\s+/).slice(0, 8).join(" ") || (reel.postedAt ? `Reel from ${day.format(reel.postedAt * 1000)}` : "Your reel");

/** The list, from what was last read. `readKnown` reads the projects first. */
export function knownLines(list: readonly VideoMade[] = videos): KnownLine[] {
  const hidden = videoNotes();
  const lines = memoryLines().map((line): KnownLine => ({
    id: line.id, kind: line.kind, text: line.text, at: line.at, where: line.from.where, ...(line.from.project ? { from: line.from.project } : {}),
    ...(line.said && line.said !== line.text ? { said: line.said } : {}), ...(line.question ? { question: line.question } : {}),
  }));
  const notes = allStyleNotes().map((note): KnownLine => ({ id: `note:${note.id}`, kind: "preference", text: note.text, at: note.at, where: note.said ? "chat" : "cuts" }));
  const made = list.filter((video) => !hidden[video.id]?.hidden).map((video): KnownLine => ({ id: `video:${video.id}`, kind: "video", text: videoText(video), at: video.at, where: "project", from: video.name }));
  // The reels on their own account are videos they made, with the real numbers Cobble read.
  const { creators, reels } = useBuddy.getState();
  const me = creators.find((creator) => creator.own);
  const posted = me ? reels.filter((reel) => reel.handle === me.handle && reel.opened && !hidden[`ig-${reel.code}`]?.hidden).map((reel): KnownLine => ({
    id: `video:ig-${reel.code}`, kind: "video", at: reel.postedAt ? reel.postedAt * 1000 : reel.foundAt, where: "project", from: reelName(reel),
    text: hidden[`ig-${reel.code}`]?.text ?? [`“${reelName(reel)}”`, "posted on their own Instagram", reel.likes !== null && `${reel.likes} likes`].filter(Boolean).join(" · "),
  })) : [];
  const saved = othersNow(creatorsNow()).map((creator): KnownLine => ({ id: `creator:${creator.handle}`, kind: "creator", text: `@${creator.handle}`, at: creator.savedAt, where: "saved" }));
  const byDate = (a: KnownLine, b: KnownLine) => b.at - a.at;
  return [...lines.filter((line) => line.kind === "life").sort(byDate), ...[...lines.filter((line) => line.kind === "preference"), ...notes].sort(byDate), ...[...made, ...posted].sort(byDate), ...saved.sort(byDate)];
}
export async function readKnown(): Promise<KnownLine[]> {
  return knownLines(await videosMade());
}

/** Edit one line. Creators have only their name, so there is nothing to edit there. */
export function editKnown(id: string, text: string): boolean {
  const words = text.replace(/\s+/g, " ").trim();
  if (!words) return false;
  if (id.startsWith("note:")) return editStyleNote(id.slice(5), words);
  if (id.startsWith("video:")) { noteVideo(id.slice(6), { text: words.slice(0, 300) }); return true; }
  if (id.startsWith("creator:")) return false;
  return editLine(id, words);
}

/** What it takes to undo deleting a line. Style notes and creators have no undo: they are saved again where they came from. */
export function undoOf(id: string): (() => void) | null {
  if (id.startsWith("video:")) return () => noteVideo(id.slice(6), { hidden: false });
  const line = memoryLine(id);
  return line ? () => restoreLine(line) : null;
}

/** Delete one line, for good, with the ideas that stood on it. */
export async function deleteKnown(id: string): Promise<boolean> {
  if (id.startsWith("note:")) { deleteStyleNote(id.slice(5)); return true; }
  if (id.startsWith("video:")) { noteVideo(id.slice(6), { hidden: true }); dropIdeasFrom("video", id.slice(6)); return true; }
  if (id.startsWith("creator:")) { await removeCreator(id.slice(8)); return true; }
  dropIdeasFrom("memory", id);
  return deleteLine(id);
}

/** Forget everything: the lines, the notes, the ideas, the saved creators and what the buddy kept. Videos stay in Your videos. */
export async function forgetEverything(): Promise<void> {
  const made = await videosMade(200).catch(() => videos);
  forgetMemory(made.map((video) => video.id));
  forgetStyleNotes();
  forgetIdeas();
  forgetTheirWords();
  try { localStorage.removeItem("cobble-nudge"); } catch { /* nothing kept */ }
  await forgetBuddy();
}

/**
 * The short summary a Plan run starts with: at most 8 things they said, 5 preferences that aren't style notes (those
 * go with every message already), the last 3 videos and the saved creators. The rest is one memory_read away.
 */
export function memorySummary(lines: readonly KnownLine[] = knownLines()): string {
  const life = lines.filter((line) => line.kind === "life");
  const likes = lines.filter((line) => line.kind === "preference" && !line.id.startsWith("note:"));
  const made = lines.filter((line) => line.kind === "video");
  const saved = lines.filter((line) => line.kind === "creator");
  const parts = [
    life.length ? `They said: ${life.slice(0, 8).map((line) => `${line.text} (${day.format(line.at)})`).join("; ")}.` : "",
    likes.length ? `They want: ${likes.slice(0, 5).map((line) => line.text).join("; ")}.` : "",
    made.length ? `Their last videos, newest first: ${made.slice(0, 3).map((line) => `${line.text.slice(0, 160)} (${day.format(line.at)})`).join("; ")}.` : "",
    saved.length ? `Creators they saved: ${saved.slice(0, 10).map((line) => line.text).join(", ")}.` : "",
  ].filter(Boolean);
  if (!parts.length) return "";
  const more = Math.max(0, life.length - 8) + Math.max(0, likes.length - 5) + Math.max(0, made.length - 3);
  return `What Cobble knows about them, from what they said before (facts with their dates; use one only when it fits, and never read them back): ${parts.join(" ")}${more ? ` ${more} more in memory_read.` : ""}`;
}

/** memory_read: every line with its id. */
export function knownText(lines: readonly KnownLine[], kind?: string): string {
  const shown = kind && kind !== "all" ? lines.filter((line) => line.kind === kind) : lines;
  if (!shown.length) return `Nothing ${kind && kind !== "all" ? `of that kind ` : ""}is known about them yet. Don't guess: ask a tiny question when a video needs a fact.`;
  const label: Record<KnownKind, string> = { life: "Things they said about their life", preference: "How they want things", video: "Videos they made, newest first (the first is their last video)", creator: "Creators they saved" };
  return (["life", "preference", "video", "creator"] as const).flatMap((group) => {
    const rows = shown.filter((line) => line.kind === group);
    return rows.length ? [`${label[group]}:`, ...rows.map((line) => `${line.id} | ${line.text}${line.said ? ` | their words: “${line.said}”` : ""} | ${day.format(line.at)}${line.from && line.kind !== "video" ? `, said in the chat while planning “${line.from}” (not necessarily in that video)` : ""}`)] : [];
  }).join("\n");
}

/** What an idea is checked against, right now. */
export function knownForIdeas(lines: readonly KnownLine[], web: readonly string[] = []): Known {
  const profile = useProfileStore.getState();
  const transcripts: Record<string, string> = {};
  const measured: Record<string, { seconds: number; cuts: number }> = {};
  for (const item of useInspirationStore.getState().items) {
    if (!item.source?.code) continue;
    if (item.transcript) transcripts[item.source.code] = item.transcript.replace(/^\d+\.\d s: /gm, "");
    const seconds = item.card?.lengthSeconds ?? 0;
    if (item.card && seconds >= 1) measured[item.source.code] = { seconds: Math.round(seconds), cuts: item.source.cutTimes?.length ?? Math.round((item.card.cutsPerMinute * seconds) / 60) };
  }
  return {
    memory: lines.filter((line) => line.kind === "life" || line.kind === "preference").map((line) => ({ id: line.id, kind: line.kind as "life" | "preference", text: line.text, said: line.said ?? line.text, at: line.at })),
    videos: lines.filter((line) => line.kind === "video").map((line) => ({ id: line.id.slice(6), name: line.from ?? line.text, text: line.text })),
    reels: creatorReels(),
    transcripts,
    measured,
    web,
    about: profile.makes.join(" "),
  };
}


/** The lines for the "What Cobble knows" view. */
export async function memoryForPage(): Promise<Array<{ kind: string; text: string; when: string; from?: string }>> {
  return (await readKnown()).map((line) => ({ kind: line.kind, text: line.text, when: day.format(line.at), ...(line.from && line.kind !== "video" ? { from: `in “${line.from}”` } : {}) }));
}
