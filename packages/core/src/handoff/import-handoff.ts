import { chooseTake, emptyTakeBoard, resolveTakeBoard, type TakeBoard } from "../captions/take-board";
import type { Take as SpokenTake, TakeLine } from "../captions/takes";

export interface HandoffLibraryItem {
  id: string;
  name: string;
  sha256: string;
}

export interface HandoffCaptions {
  style: string;
  wordsPerCaption: number;
}

export interface HandoffImport {
  ok: boolean;
  problems: string[];
  lines: TakeLine[];
  board: TakeBoard;
  captions: HandoffCaptions | null;
  missing: string[];
}

const STYLES = new Set(["default", "classic", "modern", "cinematic", "bold", "minimal", "topCenter", "centered", "pop-words"]);
const SHA = /^[a-f0-9]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Read a phone editor's handoff. Media files are matched by name and checksum
 * against what is already in the desktop library. Choices are stored as manual,
 * so an agent cannot undo them.
 */
export function importCobbleHandoff(raw: unknown, library: readonly HandoffLibraryItem[]): HandoffImport {
  const problems: string[] = [];
  const missing: string[] = [];
  if (!isRecord(raw) || raw.cobbleHandoff !== 1 || !Array.isArray(raw.media) || !Array.isArray(raw.lines) || !isRecord(raw.captions)) {
    return { ok: false, problems: ["This is not a Cobble handoff."], lines: [], board: emptyTakeBoard(), captions: null, missing };
  }
  const byName = new Map(library.map((item) => [item.name, item]));
  const declared = new Map<string, string>();
  for (const media of raw.media) {
    if (!isRecord(media) || typeof media.name !== "string" || typeof media.sha256 !== "string" || !SHA.test(media.sha256)) {
      problems.push("A media entry needs a name and a sha256.");
      continue;
    }
    declared.set(media.name, media.sha256);
    const found = byName.get(media.name);
    if (!found) missing.push(media.name);
    else if (found.sha256 !== media.sha256) problems.push(`${media.name} is on the computer but the checksum does not match.`);
  }
  const lines: TakeLine[] = [];
  let board = emptyTakeBoard();
  for (const line of raw.lines) {
    if (!isRecord(line) || typeof line.id !== "string" || typeof line.chosen !== "string" || !Array.isArray(line.takes)) {
      problems.push("A line needs an id, a chosen take, and its attempts.");
      continue;
    }
    const takes: SpokenTake[] = [];
    for (const take of line.takes) {
      if (!isRecord(take) || typeof take.id !== "string" || typeof take.media !== "string" || typeof take.start !== "number" || typeof take.end !== "number" || take.end <= take.start || !Array.isArray(take.words)) {
        problems.push(`Take ${String(take && isRecord(take) ? take.id : "?")} is missing times or words.`);
        continue;
      }
      const item = byName.get(take.media);
      const hash = declared.get(take.media);
      if (!item || !hash || item.sha256 !== hash) continue;
      const words = take.words.flatMap((word, index) => {
        if (!isRecord(word) || typeof word.text !== "string" || typeof word.start !== "number" || typeof word.end !== "number") return [];
        return [{ id: `${take.id}#${index}`, subtitleId: String(take.id), index, text: word.text, start: word.start, end: word.end, estimated: false }];
      });
      takes.push({
        id: take.id,
        mediaId: item.id,
        mediaHash: hash,
        mediaName: take.media,
        start: take.start,
        end: take.end,
        text: words.map((word) => word.text).join(" "),
        words,
        signals: { cutOff: false, restart: false, fillers: [], pauseBefore: 0, pauseAfter: null, longPauseBefore: false, longPauseAfter: false },
      });
    }
    if (!takes.length) continue;
    const spoken: TakeLine = { id: line.id, takes };
    lines.push(spoken);
    const chosen = takes.some((take) => take.id === line.chosen) ? String(line.chosen) : takes[takes.length - 1].id;
    const result = chooseTake(board, [spoken], chosen, "manual");
    if (result.ok) board = result.board;
  }
  if (lines.length) {
    const anchors = lines.map((line) => ({ mediaHash: line.takes[0].mediaHash, start: line.takes[0].start, end: line.takes[0].end }));
    const order = { anchors, by: "manual" as const };
    board = {
      ...board,
      order,
      history: [...board.history, { by: "manual", kind: "reorder", before: board.order, after: order }],
    };
  }
  const style = raw.captions.style;
  const wordsPerCaption = raw.captions.wordsPerCaption;
  const captions = typeof style === "string" && STYLES.has(style) && typeof wordsPerCaption === "number" && wordsPerCaption >= 1 && wordsPerCaption <= 12
    ? { style, wordsPerCaption }
    : null;
  if (!captions) problems.push("Caption style or words per caption is not one Cobble knows.");
  const resolved = resolveTakeBoard(lines, board);
  const sourceLines = Array.isArray(raw.lines) ? raw.lines : [];
  const kept = resolved.every((line, index) => {
    const source = sourceLines[index];
    const chosen = isRecord(source) && typeof source.chosen === "string" ? source.chosen : undefined;
    return line.chosen.id === chosen || line.chosenBy === "manual";
  });
  return {
    ok: problems.length === 0 && missing.length === 0 && kept,
    problems,
    lines,
    board,
    captions,
    missing,
  };
}

