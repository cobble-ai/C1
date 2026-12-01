import { describe, expect, it } from "vitest";
import {
  chooseTake,
  emptyTakeBoard,
  moveTakeLine,
  parseTakeBoard,
  resolveTakeBoard,
  undoAgentTakeBoardChange,
  type TakeBoard,
  type TakeBoardResult,
} from "./take-board";
import type { Take, TakeLine } from "./takes";

const take = (start: number, options: { cutOff?: boolean; hash?: string; end?: number } = {}): Take => ({
  id: `${options.hash ?? "H"}:${start * 1000}`,
  mediaId: "m",
  mediaHash: options.hash ?? "H",
  mediaName: "clip.mp4",
  start,
  end: options.end ?? start + 2,
  text: `take ${start}`,
  words: [],
  signals: {
    cutOff: options.cutOff ?? false,
    restart: false,
    fillers: [],
    pauseBefore: 0,
    pauseAfter: 0,
    longPauseBefore: false,
    longPauseAfter: false,
  },
});

const line = (...takes: Take[]): TakeLine => ({ id: takes[0].id, takes });

const a = line(take(0), take(10), take(20, { cutOff: true }));
const b = line(take(30), take(40));
const c = line(take(50));
const lines = [a, b, c];

const apply = (result: TakeBoardResult): TakeBoard => {
  if (!result.ok) throw new Error(result.reason);
  return result.board;
};
const chosen = (board: TakeBoard) => resolveTakeBoard(lines, board).map((l) => [l.chosen.start, l.chosenBy]);
const order = (board: TakeBoard, from = lines) => resolveTakeBoard(from, board).map((l) => l.id);

describe("take board", () => {
  it("defaults to the last finished attempt, in recording order", () => {
    expect(chosen(emptyTakeBoard())).toEqual([[10, "auto"], [40, "auto"], [50, "auto"]]);
    expect(order(emptyTakeBoard())).toEqual([a.id, b.id, c.id]);
  });

  it("switches the chosen take", () => {
    const board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "manual"));
    expect(chosen(board)[0]).toEqual([0, "manual"]);
    expect(chooseTake(board, lines, "nope", "manual")).toEqual({ ok: false, reason: "unknown" });
  });

  it("locks a manual choice, even one that confirms the default", () => {
    const board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[1].id, "manual"));
    expect(chosen(board)[0]).toEqual([10, "manual"]);
    expect(chooseTake(board, lines, a.takes[0].id, "agent")).toEqual({ ok: false, reason: "locked" });
  });

  it("lets a person overrule an agent, and never the reverse", () => {
    let board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "agent"));
    board = apply(chooseTake(board, lines, a.takes[1].id, "manual"));
    expect(chosen(board)[0]).toEqual([10, "manual"]);
    expect(chooseTake(board, lines, a.takes[0].id, "agent").ok).toBe(false);
  });

  it("reorders lines by hand and locks the order", () => {
    const board = apply(moveTakeLine(emptyTakeBoard(), lines, c.id, 0, "manual"));
    expect(order(board)).toEqual([c.id, a.id, b.id]);
    expect(moveTakeLine(board, lines, a.id, 2, "agent")).toEqual({ ok: false, reason: "locked" });
  });

  it("places a newly transcribed line after its recorded neighbour", () => {
    const board = apply(moveTakeLine(emptyTakeBoard(), [a, c], c.id, 0, "manual"));
    expect(order(board)).toEqual([c.id, a.id, b.id]);
  });

  it("keeps the place of lines whose media is missing while others move", () => {
    let board = apply(moveTakeLine(emptyTakeBoard(), lines, c.id, 0, "manual")); // c a b
    board = apply(moveTakeLine(board, [c, b], b.id, 0, "manual")); // a is offline
    expect(order(board, [b, c])).toEqual([b.id, c.id]);
    expect(order(board)).toEqual([b.id, c.id, a.id]);
  });

  it("keeps a choice when re-transcription shifts the times a little", () => {
    const board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "manual"));
    const shifted = line(take(0.08, { end: 2.1 }), take(10.1), take(20.05));
    expect(resolveTakeBoard([shifted], board)[0]).toMatchObject({ chosenBy: "manual", chosen: { start: 0.08 } });
  });

  it("ignores a choice made for other media", () => {
    const board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "manual"));
    const other = line(take(0, { hash: "X" }), take(10, { hash: "X" }));
    expect(resolveTakeBoard([other], board)[0].chosenBy).toBe("auto");
  });

  it("prefers the manual choice when regrouping merges two lines", () => {
    let board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "manual"));
    board = apply(chooseTake(board, lines, b.takes[0].id, "agent"));
    const merged = line(...a.takes, ...b.takes);
    expect(resolveTakeBoard([merged], board)[0]).toMatchObject({ chosenBy: "manual", chosen: { start: 0 } });
  });
});

describe("undoAgentTakeBoardChange", () => {
  it("refuses to undo a manual take choice", () => {
    const board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "manual"));
    expect(undoAgentTakeBoardChange(board)).toEqual({ ok: false, reason: "manual" });
  });

  it("refuses to undo a manual reorder", () => {
    const board = apply(moveTakeLine(emptyTakeBoard(), lines, c.id, 0, "manual"));
    expect(undoAgentTakeBoardChange(board)).toEqual({ ok: false, reason: "manual" });
  });

  it("does not reach past a manual change to an older agent change", () => {
    let board = apply(chooseTake(emptyTakeBoard(), lines, b.takes[0].id, "agent"));
    board = apply(chooseTake(board, lines, a.takes[0].id, "manual"));
    expect(undoAgentTakeBoardChange(board)).toEqual({ ok: false, reason: "manual" });
  });

  it("undoes the agent's own changes and then stops at the manual one", () => {
    let board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "manual"));
    board = apply(chooseTake(board, lines, b.takes[0].id, "agent"));
    board = apply(moveTakeLine(board, lines, c.id, 0, "agent"));
    board = apply(undoAgentTakeBoardChange(board));
    expect(order(board)).toEqual([a.id, b.id, c.id]);
    board = apply(undoAgentTakeBoardChange(board));
    expect(chosen(board)).toEqual([[0, "manual"], [40, "auto"], [50, "auto"]]);
    expect(undoAgentTakeBoardChange(board)).toEqual({ ok: false, reason: "manual" });
    expect(chosen(board)[0]).toEqual([0, "manual"]);
  });

  it("restores the agent's earlier choice", () => {
    let board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "agent"));
    board = apply(chooseTake(board, lines, a.takes[2].id, "agent"));
    board = apply(undoAgentTakeBoardChange(board));
    expect(chosen(board)[0]).toEqual([0, "agent"]);
  });

  it("reports an empty log", () => {
    expect(undoAgentTakeBoardChange(emptyTakeBoard())).toEqual({ ok: false, reason: "empty" });
  });
});

describe("parseTakeBoard", () => {
  it("round-trips a stored board and keeps the lock", () => {
    const board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "manual"));
    const restored = parseTakeBoard(JSON.parse(JSON.stringify(board)))!;
    expect(restored).toEqual(board);
    expect(chooseTake(restored, lines, a.takes[1].id, "agent").ok).toBe(false);
  });

  it("rejects other shapes and drops a damaged log whole", () => {
    expect(parseTakeBoard(null)).toBeNull();
    expect(parseTakeBoard({ version: 2 })).toBeNull();
    const board = apply(chooseTake(emptyTakeBoard(), lines, a.takes[0].id, "agent"));
    expect(parseTakeBoard({ ...board, history: [{ by: "agent", kind: "?" }, ...board.history] })?.history).toEqual([]);
  });
});
