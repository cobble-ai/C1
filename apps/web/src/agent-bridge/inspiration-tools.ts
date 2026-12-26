/** The inspiration board for the agent: list it, read one card, fix a card, keep a link, and open a version like one. */
import { BREAKDOWN_KEYS, findInspiration, useInspirationStore, type InspirationItem, type ReelBeat, type ReelBreakdown } from "../stores/inspiration-store";
import { compact, timeSince } from "../services/instagram/ig-format";
import { cardLine, hookStructure, INSPIRATION_HOOK_LABEL } from "../services/inspiration/inspiration";
import { sharedRun } from "../services/buddy/words";
import { addVersions } from "./version-timeline";
import type { AgentResult } from "./session";

export const INSPIRATION_TOOLS = new Set(["list_inspiration", "read_inspiration", "edit_inspiration", "add_inspiration_link", "apply_inspiration", "study_reel"]);

const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const fail = (text: string): AgentResult => ({ text, isError: true });

/** A studied reel's real numbers, in words: "1.2M views, 115K likes, 450 comments, posted 6 d ago". Missing ones say so. */
export function reelNumbers(item: InspirationItem): string {
  const source = item.source;
  if (!source) return "";
  if (source.platform === "file") return "none (a dropped file)";
  const parts = [
    source.views === null ? "views not shown (Instagram hides them when signed out)" : `${compact(source.views)} views`,
    source.likes === null ? "likes hidden" : `${compact(source.likes)} likes`,
    source.comments === null ? "" : `${compact(source.comments)} comments`,
    source.postedAt ? `posted ${timeSince(source.postedAt)}` : "",
  ].filter(Boolean);
  return parts.join(", ");
}

function sourceLine(item: InspirationItem): string {
  const source = item.source;
  if (!source) return "";
  if (source.platform === "file") return " A reel the person dropped in as a file: no numbers.";
  return ` From Instagram: @${source.handle}'s reel ${source.url}${source.fromProfile ? `, studied from @${source.fromProfile}'s profile` : ""}. Numbers: ${reelNumbers(item)}.`;
}

function breakdownText(breakdown: ReelBreakdown): string {
  const label: Record<keyof ReelBreakdown, string> = { hook: "Hook", format: "Format", pace: "Pace", captions: "Captions", roll: "Roll", length: "Length", payoff: "Payoff", numbers: "Numbers", whyItWorked: "Why it may have worked (a guess)" };
  return BREAKDOWN_KEYS.map((key) => `${label[key]}: ${breakdown[key]}`).join("\n");
}

function line(item: InspirationItem): string {
  if (item.kind === "link") return `${item.id} link ${item.url}${item.note ? `, note: ${item.note}` : ""}. Kept as a reference only; Cobble never opens it.`;
  if (item.status === "reading") return `${item.id} ${item.name}: still being read.`;
  if (item.status === "failed" || !item.card) return `${item.id} ${item.name}: could not be read. ${item.notes.join(" ")}`;
  return `${item.id} ${cardLine(item.name, item.card)}${sourceLine(item)}${item.breakdown ? " Has a breakdown." : item.source ? " No breakdown yet (study_reel)." : ""}${item.note ? ` Note: ${item.note}` : ""}${item.edited.length ? ` Changed by hand: ${item.edited.join(", ")}.` : ""}`;
}

export async function handleInspirationTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  const { items } = useInspirationStore.getState();
  if (tool === "list_inspiration") {
    if (!items.length) return { text: "The inspiration board is empty. The person adds reels they saved, or links with a note, in Inspiration." };
    return { text: items.map(line).join("\n") };
  }
  if (tool === "add_inspiration_link") {
    const added = useInspirationStore.getState().addLink(str(input.url) ?? "", str(input.note));
    if ("error" in added) return fail(`Not done. ${added.error}`);
    return { text: `Done. Kept ${added.item.url} as ${added.item.id}. Cobble will not open or download it; for a card, the person adds the video file.` };
  }
  const item = findInspiration(items, str(input.id));
  if (!item) return fail(`Not done. ${str(input.id) ? `No reference ${str(input.id)} on the board.` : "Pass the id of a reference."} Call list_inspiration.`);
  if (tool === "read_inspiration") {
    const notes = item.notes.length ? `\nWhat could not be read: ${item.notes.join(" ")}` : "";
    const extra = [item.breakdown ? `Breakdown:\n${breakdownText(item.breakdown)}` : "", item.transcript ? `Transcript:\n${item.transcript}` : ""].filter(Boolean).join("\n");
    return { text: `${line(item)}${item.card ? `\nTo open like it: ${hookStructure(item.card)}` : ""}${extra ? `\n${extra}` : ""}${notes}` };
  }
  if (tool === "study_reel") return studyReel(item, input);
  if (tool === "edit_inspiration") {
    const fields = typeof input.fields === "object" && input.fields !== null ? (input.fields as Record<string, unknown>) : {};
    if (!Object.keys(fields).length) return fail("Not done. Pass fields to change, such as { hook: \"story\" }.");
    const edited = useInspirationStore.getState().editCard(item.id, fields);
    if ("error" in edited) return fail(`Not done. ${edited.error}`);
    return { text: `Done. ${line(edited.item)}` };
  }
  if (tool === "apply_inspiration") {
    if (!item.card) return fail(`Not done. ${item.kind === "link" ? "A link has no card; Cobble does not open links." : "That reference has no card yet."}`);
    const structure = hookStructure(item.card);
    const kind = INSPIRATION_HOOK_LABEL[item.card.hook];
    const versionId = str(input.versionId);
    let target = versionId;
    if (!target) {
      try {
        [target] = addVersions([{ name: `${kind} hook, like ${item.name}`.slice(0, 40), brief: `Hook structure from ${item.name}: ${structure}`.slice(0, 160) }], str(input.from));
      } catch (error) {
        return fail(`Not done. ${error instanceof Error ? error.message : "The version could not be made."} Call list_versions.`);
      }
      window.dispatchEvent(new Event("cobble:variations-made"));
    }
    return {
      text: [
        versionId ? `Use ${target} for this.` : `Done. Made ${target} for this; nothing on screen changed.`,
        `${structure}`,
        `Now, with versionId ${target}: write an opening line in the person's own words that is ${kind === "Bold claim" ? "a bold claim" : `a ${kind.toLowerCase()}`} about their video, not the reference's words, and call edit_opening.${item.card.cutsInFirst3 ? " Cuts in the first seconds come from edit_trim or edit_reorder on their own footage." : ""} Then look at frames 0.5 and 1.5.`,
      ].join("\n"),
    };
  }
  return fail(`Not done. There is no tool named ${tool}.`);
}

/** How the reel went, in three beats, checked against its length and its words; an error in words when they won't do. */
export function beatsOf(raw: unknown, item: Pick<InspirationItem, "card" | "transcript">): ReelBeat[] | string | null {
  if (raw === undefined || raw === null) return null;
  const list = (Array.isArray(raw) ? raw : []).map((beat) => ({ at: Number((beat as { at?: unknown })?.at), what: String((beat as { what?: unknown })?.what ?? "").replace(/\s+/g, " ").replace(/[.!]+$/, "").trim() }));
  if (list.length !== 3 || list.some((beat) => !Number.isFinite(beat.at) || beat.at < 0 || !beat.what)) return "beats is exactly three: { at: the second it starts, what: three words at most }.";
  if (list[1].at <= list[0].at || list[2].at <= list[1].at || (item.card?.lengthSeconds && list[2].at >= item.card.lengthSeconds)) return "The beats go in order, inside the reel. Take their seconds from the frames.";
  const long = list.find((beat) => beat.what.split(" ").length > 3 || /\d/.test(beat.what));
  if (long) return `“${long.what}” is too long for a beat. Three words at most, no numbers.`;
  const copied = list.map((beat) => sharedRun(beat.what, (item.transcript ?? "").replace(/^\d+\.\d s: /gm, ""), 3)).find(Boolean);
  if (copied) return `“${copied}” is the creator's wording. Say what happens in your own words.`;
  return list.map((beat) => ({ at: Math.round(beat.at * 10) / 10, what: beat.what }));
}

/** study_reel: a studied reel's frames, transcript and numbers; or, with breakdown, save Claude's breakdown on it. */
async function studyReel(item: InspirationItem, input: Record<string, unknown>): Promise<AgentResult> {
  if (!item.source) return fail(`Not done. ${item.name} was not studied from Instagram. Only reels the person picked in the Inspiration tab can be studied; you never open Instagram yourself.`);
  if (item.status === "reading") return fail("Not done. Cobble is still studying this reel. Try again in a moment.");
  const raw = input.breakdown;
  if (raw !== undefined) {
    if (typeof raw !== "object" || raw === null) return fail("Not done. breakdown is an object with hook, format, pace, captions, roll, length, payoff, numbers and whyItWorked.");
    const fields = raw as Record<string, unknown>;
    const missing = BREAKDOWN_KEYS.filter((key) => typeof fields[key] !== "string" || !(fields[key] as string).trim());
    if (missing.length) return fail(`Not done. The breakdown is missing ${missing.join(", ")}.`);
    const breakdown = Object.fromEntries(BREAKDOWN_KEYS.map((key) => [key, (fields[key] as string).trim().slice(0, key === "whyItWorked" ? 400 : 240)])) as unknown as ReelBreakdown;
    const source = item.source;
    // Praise needs numbers: with no views and no likes, a breakdown can't say it did well.
    if (source.views === null && source.likes === null && /\b(went viral|did (really |very )?well|blew up|performed (well|great)|huge hit|millions of views)\b/i.test(`${breakdown.numbers} ${breakdown.whyItWorked}`)) {
      return fail("Not done. This reel has no numbers (Instagram hid them), so the breakdown can't say it did well. Say what it does, and keep why it may have worked as a guess.");
    }
    const beats = beatsOf(input.beats, item);
    if (typeof beats === "string") return fail(`Not done. ${beats}`);
    useInspirationStore.getState().setStudied(item.id, { breakdown, ...(beats ? { beats } : {}) });
    return { text: `Done. Saved the breakdown on ${item.name}. Use it as a source by name with its real numbers (${reelNumbers(item)}); take the structure, not the words.` };
  }
  const card = item.card;
  const { framesFor } = await import("../services/instagram/study");
  let images: AgentResult["images"] = [];
  let frameNote = "";
  try {
    const frames = await framesFor(item.source.code, item.source.cutTimes ?? [], card?.lengthSeconds ?? 30);
    images = frames.map((frame) => ({ mimeType: "image/jpeg", data: frame.data }));
    frameNote = `Frames at ${frames.map((frame) => `${frame.time} s`).join(", ")}.`;
  } catch {
    frameNote = item.videoKept === false ? "No frames: the person deleted the video and kept the notes." : "No frames: the video could not be read from the bridge.";
  }
  const lines = [
    `${item.id} ${item.name}.${sourceLine(item)}`,
    card ? `Read on this computer: ${cardLine(item.name, card)}` : "",
    item.source.cutTimes?.length ? `Cuts at ${item.source.cutTimes.map((time) => `${Math.round(time * 10) / 10} s`).join(", ")}.` : "",
    item.transcript ? `Transcript:\n${item.transcript}` : "Transcript: no speech was found.",
    frameNote,
    "Now call study_reel again with this id and a breakdown (hook, format, pace, captions, roll, length, payoff, numbers, whyItWorked). Numbers: only the real ones above. whyItWorked is a guess; say so. Pass beats too: how it goes in exactly three, each with the second it starts and at most three plain words for what is seen (“Their problem”, “You build it”, “Their face”), never the creator's words.",
  ].filter(Boolean);
  return { text: lines.join("\n"), images };
}
