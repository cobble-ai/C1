import type { Take, TakeLine } from "./takes";

/**
 * The decisions made over the grouped takes: which attempt each line uses and the order of the lines. The board is not
 * part of the project's action history, so project undo never touches it. It keeps its own short change log, and every
 * change records who made it. A manual choice is locked: an agent can neither replace it nor undo it.
 */

export const TAKE_BOARD_VERSION = 1;
const HISTORY_LIMIT = 200;

export type TakeActor = "manual" | "agent";

/** Points at a stretch of speech by time, so a choice survives re-grouping and re-transcription. */
export interface TakeRef {
  readonly mediaHash: string;
  readonly start: number;
  readonly end: number;
}

export interface TakeChoice {
  readonly ref: TakeRef;
  readonly by: TakeActor;
}

export interface TakeOrder {
  /** One anchor per line, in the chosen order; empty means recording order. */
  readonly anchors: readonly TakeRef[];
  readonly by: TakeActor | null;
}

export type TakeChange =
  | { readonly by: TakeActor; readonly kind: "choose"; readonly added: TakeChoice; readonly replaced: readonly TakeChoice[] }
  | { readonly by: TakeActor; readonly kind: "reorder"; readonly before: TakeOrder; readonly after: TakeOrder };

export interface TakeBoard {
  readonly version: typeof TAKE_BOARD_VERSION;
  readonly choices: readonly TakeChoice[];
  readonly order: TakeOrder;
  readonly history: readonly TakeChange[];
}

export const emptyTakeBoard = (): TakeBoard => ({
  version: TAKE_BOARD_VERSION,
  choices: [],
  order: { anchors: [], by: null },
  history: [],
});

export type TakeBoardResult =
  | { readonly ok: true; readonly board: TakeBoard }
  | { readonly ok: false; readonly reason: "locked" | "manual" | "empty" | "unknown" };

const refOf = (take: Take): TakeRef => ({ mediaHash: take.mediaHash, start: take.start, end: take.end });

/** Share of the combined span two stretches of one file have in common. */
function overlap(a: TakeRef, b: TakeRef): number {
  if (a.mediaHash !== b.mediaHash) return 0;
  const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const span = Math.max(a.end, b.end) - Math.min(a.start, b.start);
  if (span <= 0) return a.start === b.start ? 1 : 0;
  return Math.max(0, shared) / span;
}

const SAME_TAKE = 0.5;

/** The take of a line that a reference means, if any. */
function takeFor(ref: TakeRef, takes: readonly Take[]): Take | undefined {
  let found: Take | undefined;
  let best = SAME_TAKE;
  for (const take of takes) {
    const score = overlap(ref, take);
    if (score >= best) {
      best = score;
      found = take;
    }
  }
  return found;
}

export interface BoardLine extends TakeLine {
  readonly chosen: Take;
  /** "auto" while nobody has decided; "manual" lines are locked against agents. */
  readonly chosenBy: TakeActor | "auto";
}

/** The attempt used before anyone chooses: the last finished one, else the last one. */
export const defaultTake = (takes: readonly Take[]): Take =>
  [...takes].reverse().find((take) => !take.signals.cutOff) ?? takes[takes.length - 1];

function decide(line: TakeLine, choices: readonly TakeChoice[]): BoardLine {
  // Re-grouping can bring two earlier choices into one line: manual beats agent, then the newer wins.
  let manual: { take: Take; by: TakeActor } | undefined;
  let agent: { take: Take; by: TakeActor } | undefined;
  for (const choice of choices) {
    const take = takeFor(choice.ref, line.takes);
    if (!take) continue;
    if (choice.by === "manual") manual = { take, by: choice.by };
    else agent = { take, by: choice.by };
  }
  const decided = manual ?? agent;
  return { ...line, chosen: decided?.take ?? defaultTake(line.takes), chosenBy: decided?.by ?? "auto" };
}

/** Lines in board order with their chosen attempt. Lines the order does not know yet follow their recorded neighbour. */
export function resolveTakeBoard(lines: readonly TakeLine[], board: TakeBoard): BoardLine[] {
  const rank = new Map<TakeLine, number>();
  for (const line of lines) {
    const index = board.order.anchors.findIndex((anchor) => takeFor(anchor, line.takes));
    if (index >= 0) rank.set(line, index);
  }
  const ordered = lines.filter((line) => rank.has(line)).sort((a, b) => rank.get(a)! - rank.get(b)!);
  lines.forEach((line, i) => {
    if (rank.has(line)) return;
    const previous = i > 0 ? ordered.indexOf(lines[i - 1]) : -1;
    ordered.splice(previous + 1, 0, line);
  });
  return ordered.map((line) => decide(line, board.choices));
}

const record = (history: readonly TakeChange[], change: TakeChange): TakeChange[] =>
  [...history, change].slice(-HISTORY_LIMIT);

/** Use one attempt for its line. An agent may not replace a manual choice. */
export function chooseTake(
  board: TakeBoard,
  lines: readonly TakeLine[],
  takeId: string,
  by: TakeActor,
): TakeBoardResult {
  const line = lines.find((candidate) => candidate.takes.some((take) => take.id === takeId));
  if (!line) return { ok: false, reason: "unknown" };
  const take = line.takes.find((candidate) => candidate.id === takeId)!;
  const current = decide(line, board.choices);
  if (by === "agent" && current.chosenBy === "manual") return { ok: false, reason: "locked" };
  if (current.chosenBy === by && current.chosen.id === takeId) return { ok: true, board };
  const replaced = board.choices.filter((choice) => takeFor(choice.ref, line.takes));
  const added: TakeChoice = { ref: refOf(take), by };
  return {
    ok: true,
    board: {
      ...board,
      choices: [...board.choices.filter((choice) => !replaced.includes(choice)), added],
      history: record(board.history, { by, kind: "choose", added, replaced }),
    },
  };
}

/** Move a line to a position in the displayed order. An agent may not rearrange a manual order. */
export function moveTakeLine(
  board: TakeBoard,
  lines: readonly TakeLine[],
  lineId: string,
  toIndex: number,
  by: TakeActor,
): TakeBoardResult {
  const shown = resolveTakeBoard(lines, board);
  const from = shown.findIndex((line) => line.id === lineId);
  if (from < 0 || !Number.isInteger(toIndex)) return { ok: false, reason: "unknown" };
  if (by === "agent" && board.order.by === "manual") return { ok: false, reason: "locked" };
  const to = Math.max(0, Math.min(shown.length - 1, toIndex));
  if (to === from) return { ok: true, board };
  const next = [...shown];
  next.splice(to, 0, ...next.splice(from, 1));
  const entries: Array<{ ref: TakeRef; line?: BoardLine }> = next.map((line) => ({ ref: refOf(line.takes[0]), line }));
  // Keep the place of lines whose media is not loaded right now: each stays after its earlier neighbour.
  let after = -1;
  for (const anchor of board.order.anchors) {
    const at = entries.findIndex((entry) => entry.line && takeFor(anchor, entry.line.takes));
    if (at >= 0) after = at;
    else entries.splice(++after, 0, { ref: anchor });
  }
  const anchors = entries.map((entry) => entry.ref);
  const order: TakeOrder = { anchors, by };
  return {
    ok: true,
    board: {
      ...board,
      order,
      history: record(board.history, { by, kind: "reorder", before: board.order, after: order }),
    },
  };
}

/**
 * Undo the newest change, for the agent bridge. It stops at anything made by hand: a manual choice or order is
 * never reverted here.
 */
export function undoAgentTakeBoardChange(board: TakeBoard): TakeBoardResult {
  const change = board.history[board.history.length - 1];
  if (!change) return { ok: false, reason: "empty" };
  if (change.by !== "agent") return { ok: false, reason: "manual" };
  const history = board.history.slice(0, -1);
  if (change.kind === "reorder") return { ok: true, board: { ...board, order: change.before, history } };
  const choices = board.choices.filter(
    (choice) => !(choice.by === "agent" && overlap(choice.ref, change.added.ref) === 1),
  );
  return { ok: true, board: { ...board, choices: [...choices, ...change.replaced], history } };
}

/* ------------------------------ stored form ------------------------------ */

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
const isActor = (value: unknown): value is TakeActor => value === "manual" || value === "agent";
const isRef = (value: unknown): value is TakeRef =>
  isRecord(value) &&
  typeof value.mediaHash === "string" &&
  Number.isFinite(value.start) &&
  Number.isFinite(value.end);
const isChoice = (value: unknown): value is TakeChoice => isRecord(value) && isActor(value.by) && isRef(value.ref);
const isOrder = (value: unknown): value is TakeOrder =>
  isRecord(value) &&
  Array.isArray(value.anchors) &&
  value.anchors.every(isRef) &&
  (value.by === null || isActor(value.by));
const isChange = (value: unknown): value is TakeChange => {
  if (!isRecord(value) || !isActor(value.by)) return false;
  if (value.kind === "reorder") return isOrder(value.before) && isOrder(value.after);
  return value.kind === "choose" && isChoice(value.added) && Array.isArray(value.replaced) && value.replaced.every(isChoice);
};

/** Validate a stored board; `null` when it is not one this version wrote. */
export function parseTakeBoard(value: unknown): TakeBoard | null {
  if (!isRecord(value) || value.version !== TAKE_BOARD_VERSION) return null;
  if (!Array.isArray(value.choices) || !isOrder(value.order) || !Array.isArray(value.history)) return null;
  // A damaged log entry drops the whole log: undoing past a gap could revert something made by hand.
  return {
    version: TAKE_BOARD_VERSION,
    choices: value.choices.filter(isChoice),
    order: value.order,
    history: value.history.every(isChange) ? (value.history as TakeChange[]) : [],
  };
}
