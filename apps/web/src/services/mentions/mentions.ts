/**
 * `@` in the box (prompt 20, part 7): a menu of Styles ›, Your videos ›, Inspiration ›, Library ›, then "Upload from
 * this computer…". Typing after the @ filters; a pick becomes a chip in the message, and the agent gets that item's
 * data with the message. Everything here is also reachable another way (the style pill, the sidebar, the
 * Inspiration tab, the editor's media panel); @ is a shortcut, not the only door.
 */
import type { InspirationItem } from "../../stores/inspiration-store";
import type { NamedStyle } from "../../stores/style-store";
import type { SavedProject } from "../projects";

export type MentionKind = "style" | "video" | "inspiration" | "media" | "canvas";

export interface Mention {
  kind: MentionKind;
  id: string;
  name: string;
  /** A short second line for the menu. */
  detail: string;
  /** What the agent is told when this is picked. */
  data: string;
}

export const MENTION_GROUPS: ReadonlyArray<{ kind: MentionKind; label: string }> = [
  { kind: "style", label: "Styles" },
  { kind: "video", label: "Your videos" },
  { kind: "inspiration", label: "Inspiration" },
  { kind: "media", label: "Library" },
  { kind: "canvas", label: "Views" },
];

export type MenuRow =
  | { type: "group"; kind: MentionKind; label: string }
  | { type: "item"; item: Mention }
  | { type: "rule" }
  | { type: "upload" };

export type MentionSources = Record<Exclude<MentionKind, "canvas">, Mention[]> & { canvas?: Mention[] };

/** How many matches a typed filter shows across every group. */
export const MENTION_MATCHES = 8;

/** "@fa" right before the caret, at the start or after a space. Null when the caret isn't in an @ word. */
export function atQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const found = /(?:^|\s)@([^\s@]{0,40})$/.exec(before);
  if (!found) return null;
  return { start: caret - found[1].length - 1, query: found[1] };
}

const matches = (query: string, ...fields: string[]) => {
  const want = query.trim().toLowerCase();
  return !want || fields.some((field) => field.toLowerCase().includes(want));
};

/**
 * The rows to show. At the top with nothing typed: the four groups, a rule, Upload. Inside a group: its items. At the
 * top with something typed: matching groups, then up to 8 matching items from every group, a rule, Upload.
 */
export function menuRows(sources: MentionSources, group: MentionKind | null, query: string): MenuRow[] {
  if (group) return (sources[group] ?? []).filter((item) => matches(query, item.name, item.detail)).map((item) => ({ type: "item", item }));
  // Views belong to this video: the group shows once it has one.
  const groups: MenuRow[] = MENTION_GROUPS.filter((g) => (g.kind !== "canvas" || (sources.canvas?.length ?? 0) > 0) && matches(query, g.label)).map((g) => ({ type: "group", ...g }));
  const items: MenuRow[] = query.trim()
    ? MENTION_GROUPS.flatMap((g) => sources[g.kind] ?? []).filter((item) => matches(query, item.name, item.detail)).slice(0, MENTION_MATCHES).map((item) => ({ type: "item", item }))
    : [];
  const upload: MenuRow[] = matches(query, "Upload from this computer") ? [{ type: "rule" }, { type: "upload" }] : [];
  return [...groups, ...items, ...upload];
}

/** Replace the "@query" being typed with "@Name ". Returns the new text and where the caret goes. */
export function insertMention(text: string, at: { start: number; query: string }, name: string): { text: string; caret: number } {
  const end = at.start + 1 + at.query.length;
  const token = `${atName(name)} `;
  return { text: text.slice(0, at.start) + token + text.slice(end).replace(/^ /, ""), caret: at.start + token.length };
}

/** Take the "@query" out (for Upload, which adds a file instead of a word). */
export function dropAtQuery(text: string, at: { start: number; query: string }): { text: string; caret: number } {
  const end = at.start + 1 + at.query.length;
  return { text: text.slice(0, at.start) + text.slice(end), caret: at.start };
}

/** "@Name", without doubling an @ the name already starts with ("@natgeo's reel"). */
export const atName = (name: string) => `@${name.replace(/^@+/, "")}`;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const seconds = (value: number | undefined) => (value && value > 0 ? `${Math.round(value)} s` : "");

export function styleMention(style: NamedStyle): Mention {
  const values = Object.entries(style.values).filter(([, value]) => value !== null && value !== undefined).map(([key, value]) => `${key} ${String(value)}`).join(", ");
  return {
    kind: "style",
    id: style.id,
    name: style.name,
    detail: style.sources.length ? `${style.sources.length} videos` : "",
    data: `${atName(style.name)} is their saved style “${style.name}”: ${clip(values, 500)}. read_style shows it in full; apply_style takes the name.`,
  };
}

export function videoMention(video: SavedProject): Mention {
  const facts = [
    video.planLines !== undefined ? `${video.planLines} plan lines` : "",
    video.clipCount !== undefined ? `${video.clipCount} media items` : "",
    seconds(video.duration),
    `last edited ${new Date(video.editedAt).toISOString().slice(0, 10)}`,
  ].filter(Boolean).join(", ");
  return {
    kind: "video",
    id: video.id,
    name: video.name,
    detail: new Date(video.editedAt).toLocaleDateString(),
    data: `${atName(video.name)} is one of their own past videos (project ${video.id}): ${facts}. read_past_videos has more about it. It is not footage for this video.`,
  };
}

export function inspirationMention(item: InspirationItem): Mention {
  const who = item.source?.handle ? `@${item.source.handle}'s reel` : item.kind === "link" ? "a link" : "a video";
  const numbers = item.source ? [item.source.views !== null ? `${item.source.views} views` : "", item.source.likes !== null ? `${item.source.likes} likes` : ""].filter(Boolean).join(", ") : "";
  const breakdown = item.breakdown ? Object.entries(item.breakdown).map(([key, value]) => `${key}: ${value}`).join("; ") : "";
  return {
    kind: "inspiration",
    id: item.id,
    name: item.name,
    detail: item.source?.handle ? `@${item.source.handle}` : item.kind === "link" ? "Link" : "Video",
    data: `${atName(item.name)} is on their inspiration board (id ${item.id}), ${who}${numbers ? ` (${numbers})` : ""}.${breakdown ? ` Breakdown: ${clip(breakdown, 900)}.` : ""}${item.note ? ` Their note: ${clip(item.note, 200)}.` : ""} read_inspiration with this id has the rest. Take its structure, not its words.`,
  };
}

export function mediaMention(item: { id: string; name: string; type: string; metadata?: { duration?: number } }): Mention {
  const length = seconds(item.metadata?.duration);
  return {
    kind: "media",
    id: item.id,
    name: item.name,
    detail: [item.type, length].filter(Boolean).join(" · "),
    data: `${atName(item.name)} is a ${item.type} in this video's library (media id ${item.id}${length ? `, ${length}` : ""}). read_media and inspect_media take this id.`,
  };
}

/** One of this video's views (prompt 22). */
export function canvasMention(canvas: { id: string; title: string; template?: string }): Mention {
  return {
    kind: "canvas",
    id: canvas.id,
    name: canvas.title,
    detail: canvas.template ? "View" : "Your own view",
    data: `${atName(canvas.title)} is one of this video's views (canvas ${canvas.id}${canvas.template ? `, from the ${canvas.template} template` : ", its own page"}). canvas_read shows it, canvas_look shows how it looks, canvas_update changes it.`,
  };
}

/** The lines the agent gets with the message: one per chip, once each. */
export function mentionContext(mentions: readonly Mention[]): string {
  const seen = new Set<string>();
  const lines = mentions.filter((m) => { const key = `${m.kind}:${m.id}`; if (seen.has(key)) return false; seen.add(key); return true; }).map((m) => `- ${m.data}`);
  return lines.length ? `The person pointed at these with @ in their message:\n${lines.join("\n")}` : "";
}
