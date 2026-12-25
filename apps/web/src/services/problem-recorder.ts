/**
 * Fills the problem log while Cobble is used: watches the stores and notes what happened by name (problem-log.ts).
 * Loaded after the first screen is up. Everything stays in this tab.
 */
import { usePanel } from "../agent-bridge/agent-panel";
import { onBridgeGone } from "../agent-bridge/bridge-gone";
import { getBridgeSnapshot, subscribeBridge } from "../agent-bridge/client";
import { useNotificationStore } from "../stores/notification-store";
import { useProfileStore } from "../stores/profile-store";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { claudeProblem, replyProblem } from "./plain-errors";
import { noteAction, noteError, noteProblem, scrubError, setPrivateWords, type ActionKey, type PrivateWords } from "./problem-log";

const SCREENS: Record<string, ActionKey> = { "": "open-home", home: "open-home", script: "open-plan", film: "open-film", "new-video": "open-new-video", plan: "open-check-plan", cut: "open-cut", editor: "open-editor", done: "open-done" };

/** The screen an address is, by name only: the address itself (project ids, queries) is never kept. */
export function screenOf(hash: string): ActionKey {
  const parts = hash.replace(/^#?\/?/, "").split("?")[0].split("/");
  const screen = parts[0] === "project" ? parts[2] ?? "" : parts[0];
  return Object.prototype.hasOwnProperty.call(SCREENS, screen) ? SCREENS[screen] : "open-other";
}

/** An edit by the family of its action, never by its label (a label can hold a clip's or a preset's name). */
export function editOf(type: string): ActionKey {
  const family = type.split("/")[0];
  if (family === "clip" || family === "timeline") return "edit-clips";
  if (family === "text" || family === "subtitle") return "edit-text";
  if (family.startsWith("audio")) return "edit-sound";
  if (family === "track" || family === "trackAutomation") return "edit-tracks";
  if (["effect", "transform", "keyframe", "transition", "effectPreset", "transitionPreset", "mask"].includes(family)) return "edit-look";
  if (/plan/i.test(family)) return "edit-plan";
  return "edit-other";
}

/** Values that hold no words anyone wrote, and are heavy. */
const SKIP = new Set(["blob", "fileHandle", "waveformData", "filmstripThumbnails", "thumbnailUrl", "keyframes", "peaks", "before", "id", "type"]);
const NAME_KEYS = new Set(["name", "title", "sourceName", "fileName", "handle"]);

/** Every text in a value, and which of them are names. Capped, so an error in a long project stays cheap. */
export function collectWords(value: unknown, into: { names: string[]; texts: string[] } = { names: [], texts: [] }, limit = { left: 40_000 }, key = "", depth = 0): PrivateWords {
  if (limit.left <= 0 || depth > 14) return into;
  if (typeof value === "string") {
    limit.left -= 1;
    if (!value.trim() || value.length > 200_000 || value.startsWith("data:")) return into;
    if (NAME_KEYS.has(key)) {
      // The names Cobble gives by itself say nothing about anyone, and would take "video" out of every error.
      if (/^(?:Main|Video|Audio|Text|Captions|Graphics|Music|Voice|B-roll|Untitled|New)(?: \d+)?$/i.test(value.trim())) return into;
      const text = value.slice(0, 300);
      into.names.push(text, text.replace(/\.[^.]+$/, ""));
    } else into.texts.push(value);
    return into;
  }
  if (!value || typeof value !== "object" || ArrayBuffer.isView(value) || value instanceof ArrayBuffer || (typeof Blob !== "undefined" && value instanceof Blob)) return into;
  if (value instanceof Map || value instanceof Set) {
    for (const item of value.values()) collectWords(item, into, limit, key, depth + 1);
    return into;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectWords(item, into, limit, key, depth + 1);
    return into;
  }
  for (const [name, item] of Object.entries(value)) if (!SKIP.has(name) && typeof item !== "function") collectWords(item, into, limit, name, depth + 1);
  return into;
}

/** The names and texts of everything open now: the project, its words, the chat, and the person's own name. */
export function openWords(): PrivateWords {
  const { project } = useProjectStore.getState();
  const panel = usePanel.getState();
  const found = collectWords({
    project,
    said: Object.values(getSourceTranscriptStore().getState().entries).map((entry) => entry.record?.cues),
    chat: panel.cards, earlier: panel.history,
  });
  const person = useProfileStore.getState().name;
  return { names: [...found.names, ...(person ? [person] : [])], texts: found.texts };
}

let recording = false;

export function startProblemRecorder(): void {
  if (recording) return;
  recording = true;
  setPrivateWords(openWords);

  noteAction("reloaded");
  let screen = screenOf(window.location.hash);
  noteAction(screen);
  const look = () => {
    const next = screenOf(window.location.hash);
    if (next !== screen) noteAction(next);
    screen = next;
  };
  window.addEventListener("hashchange", look);
  window.addEventListener("popstate", look);

  // What was asked of Cobble, and how it ended. Never the words.
  usePanel.subscribe((state, previous) => {
    if (state.cards === previous.cards) return;
    for (const card of state.cards) {
      const before = previous.cards.find((item) => item.id === card.id);
      const live = card.state === "starting" || card.state === "running";
      if (!before) { if (live) noteAction("asked-cobble"); continue; }
      if (live || (before.state !== "starting" && before.state !== "running")) continue;
      if (card.state === "stopped") noteAction("cobble-stopped");
      const problem = card.state === "failed" ? claudeProblem(card.result, { signedOut: card.signedOut }) : card.state === "done" ? replyProblem(card.result) : null;
      if (problem) {
        noteProblem(`claude-${problem.kind}`);
        if (problem.kind === "unknown" && scrubError(card.result ?? "").text) noteError({ name: "Error", message: card.result ?? "" });
      } else if (card.state === "done") noteAction("cobble-done");
    }
  });

  let paired = getBridgeSnapshot().status === "paired";
  let old = false;
  let other = false;
  if (paired) noteAction("connected");
  onBridgeGone(() => noteProblem("claude-connection-lost"));
  subscribeBridge(() => {
    const now = getBridgeSnapshot();
    if (now.status === "paired" && !paired) noteAction("connected");
    paired = now.status === "paired";
    if (now.status === "impostor" && !other) noteProblem("bridge-other");
    other = now.status === "impostor";
    if (paired && now.outdated && !old) noteProblem("bridge-outdated");
    old = paired && now.outdated;
  });

  // Clips by their number, edits by their kind. Looked at a moment after a change, so a drag is one look.
  let { project } = useProjectStore.getState();
  let last = useProjectStore.getState().actionExecutor.getHistory().getHistoryEntries().at(-1);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    timer = undefined;
    const state = useProjectStore.getState();
    const entry = state.actionExecutor.getHistory().getHistoryEntries().at(-1);
    if (state.project.id === project.id) {
      const more = state.project.mediaLibrary.items.length - project.mediaLibrary.items.length;
      if (more > 0) noteAction("clips-added", more);
      else if (more < 0) noteAction("clips-removed", -more);
      if (entry && entry !== last) noteAction(editOf(entry.action.type));
    }
    project = state.project;
    last = entry;
  };
  useProjectStore.subscribe((state, previous) => { if (state.project !== previous.project) timer ??= setTimeout(changed, 800); });

  getSourceTranscriptStore().subscribe((state, previous) => {
    if (state.entries === previous.entries) return;
    for (const [id, entry] of Object.entries(state.entries)) if (entry.status === "error" && previous.entries[id]?.status !== "error") noteProblem("transcribe-failed");
  });

  // Errors the person was shown that have no name of their own: kept only if anything is left of them.
  useNotificationStore.subscribe((state, previous) => {
    for (const note of state.notifications) {
      if (note.noted || (note.type !== "error" && note.type !== "warning") || previous.notifications.some((item) => item.id === note.id)) continue;
      const message = `${note.title}. ${note.message ?? ""}`;
      if (scrubError(message).text) noteError(message);
    }
  });
}
