import { describe, expect, it } from "vitest";
import type { PlanDecision, Subtitle } from "@openreel/core";
import { estimateSeconds, spliceCues, type BuildProgress } from "./plan-build-apply";
import { cardLine, lineName, optionText, questionText, stageRows } from "../components/video-plan/cut/cut-words";

const plain = (key: string, params?: Record<string, string | number>) => key.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? `{${name}}`));
const cue = (id: string, start: number, end: number): Subtitle => ({ id, text: id, startTime: start, endTime: end, words: [{ text: id, startTime: start, endTime: end }] }) as Subtitle;

describe("spliceCues: a one-line rebuild", () => {
  it("drops the line's old cues, moves later ones by the change in length, and puts the new ones in", () => {
    const cues = [cue("a", 0, 1), cue("b", 1.2, 2), cue("c", 2.1, 3), cue("d", 3.5, 4)];
    const out = spliceCues(cues, { start: 1.1, oldEnd: 3.1, newEnd: 3.6 }, [cue("n", 1.2, 3.4)]);
    expect(out.map((item) => [item.id, item.startTime, item.endTime])).toEqual([["a", 0, 1], ["n", 1.2, 3.4], ["d", 4, 4.5]]);
    expect(out[2].words![0].startTime).toBe(4);
  });
  it("a line that was missing goes in between without dropping anything", () => {
    const cues = [cue("a", 0, 1), cue("b", 1, 2)];
    const out = spliceCues(cues, { start: 1, oldEnd: 1, newEnd: 2.5 }, [cue("n", 1, 2.4)]);
    expect(out.map((item) => [item.id, item.startTime])).toEqual([["a", 0], ["n", 1], ["b", 2.5]]);
  });
});

describe("the screen's words", () => {
  const decision = (kind: string, params: Record<string, string | number>): PlanDecision => ({ id: "d", lineId: "L", kind, question: "x", options: [], params });
  it("every question is at most 14 words", () => {
    for (const d of [
      decision("picture-longer", { name: "screen recording", line: "12", seconds: 13.5 }),
      decision("picture-shorter", { name: "B-roll", line: "Hook", seconds: 2.1 }),
      decision("choose-clip", { line: "End" }),
    ]) {
      const text = questionText(plain, d);
      expect(text.split(/\s+/).length, text).toBeLessThanOrEqual(14);
    }
    expect(questionText(plain, decision("picture-shorter", { name: "B-roll", line: "Hook", seconds: 2.1 }))).toBe("The B-roll for the hook is 2.1 s short. What fills the rest?");
  });
  it("names lines as people read them", () => {
    expect([lineName(plain, "Hook"), lineName(plain, "3"), lineName(plain, "End")]).toEqual(["the hook", "line 3", "the end"]);
    expect(optionText(plain, "Use the middle")).toBe("Use the middle");
  });
  it("ticks the stages in order and says which line is being laid out", () => {
    const progress: BuildProgress = { projectId: "p", stage: "layouts", lineCount: 6, lineIndex: 3, startedAt: 0 };
    const rows = stageRows(plain, progress);
    expect(rows.map((row) => row.state)).toEqual(["done", "done", "done", "now", "later", "later"]);
    expect(rows[0].text).toBe("Matched clips to your 6 lines");
    expect(rows[3].text).toBe("Building layouts (line 3 of 6)");
    expect(cardLine(plain, progress)).toBe("Making the cut, line 3 of 6");
    expect(stageRows(plain, { ...progress, stage: "done" }).every((row) => row.state === "done")).toBe(true);
    expect(stageRows(plain, { ...progress, stage: "pick", waitingFor: 2 })[1].text).toBe("Waiting for 2 clips to finish transcribing");
  });
  it("estimates the time left from the time each step took", () => {
    const progress: BuildProgress = { projectId: "p", stage: "layouts", lineCount: 6, lineIndex: 4, startedAt: 0 };
    // 6 of 11 steps in 6 s: about 5 s left.
    expect(estimateSeconds(progress, 6_000)).toBe(5);
    expect(estimateSeconds({ ...progress, stage: "done" }, 9_000)).toBe(0);
    expect(estimateSeconds({ ...progress, stage: "pick", waitingFor: 1 }, 9_000)).toBeNull();
  });
});
