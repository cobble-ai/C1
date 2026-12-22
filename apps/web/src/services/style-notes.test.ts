import { beforeEach, describe, expect, it } from "vitest";
import { PLAN_LINE_META_KEY, type Project } from "@openreel/core";
import { buildPreferences, cutChanges, deleteStyleNote, learnFromExport, MAX_NOTES, noteSaid, observe, styleNotes, styleNotesContext } from "./style-notes";

const clip = (lineId: string, inPoint: number, outPoint: number) => ({ id: `c-${lineId}`, mediaId: "talk", inPoint, outPoint, startTime: 0, duration: outPoint - inPoint, metadata: { [PLAN_LINE_META_KEY]: lineId, planPart: "speech" } });
const project = (id: string, clips: unknown[], extra: Record<string, unknown> = {}) => ({
  id,
  timeline: { tracks: [{ clips }], subtitles: [] },
  videoPlan: {
    built: { at: 1, lines: {} },
    matches: [
      { lineId: "a", speech: { mediaId: "talk", sourceIn: 1, sourceOut: 4 } },
      { lineId: "b", speech: { mediaId: "talk", sourceIn: 5, sourceOut: 8 } },
    ],
    autoChanges: [],
    decisions: [],
    ...extra,
  },
}) as unknown as Project;

describe("style notes (prompt 21)", () => {
  beforeEach(() => localStorage.clear());

  it("finds lines trimmed at the start against what Cobble built", () => {
    const changes = cutChanges(project("p1", [clip("a", 2, 4), clip("b", 5.9, 8)]));
    expect(changes).toEqual([{ kind: "trim-start", text: "You trim the start of lines short.", times: 2 }]);
  });

  it("a pattern shows once seen twice, not from one sighting", () => {
    learnFromExport(project("p1", [clip("a", 2, 4), clip("b", 5, 8)]));
    expect(styleNotes()).toEqual([]);
    learnFromExport(project("p1", [clip("a", 2, 4), clip("b", 5, 8)]));
    expect(styleNotes()).toEqual([]);
    learnFromExport(project("p2", [clip("a", 2, 4), clip("b", 5, 8)]));
    expect(styleNotes().map((note) => note.text)).toEqual(["You trim the start of lines short."]);
    expect(styleNotesContext()).toContain("You trim the start of lines short.");
  });

  it("said out loud is a note at once; a deleted pattern is not learned again", () => {
    expect(noteSaid("ok thanks. always make it vertical")?.text).toBe("Always make it vertical.");
    expect(noteSaid("make it vertical")).toBeNull();
    const id = styleNotes()[0].id;
    deleteStyleNote(id);
    expect(styleNotes()).toEqual([]);
    expect(noteSaid("always make it vertical")).toBeNull();
  });

  it("shows at most 5, newest first", () => {
    for (let i = 0; i < 7; i += 1) noteSaid(`always do thing ${i}`, i);
    expect(styleNotes()).toHaveLength(MAX_NOTES);
    expect(styleNotes()[0].text).toBe("Always do thing 6.");
  });

  it("the cut builder keeps pauses and takes the words per caption", () => {
    observe("keep-pauses", "You keep your pauses in.", "p1", 2);
    observe("caption-words", "You like 2 words per caption.", "p1", 1, 2);
    observe("caption-words", "You like 2 words per caption.", "p2", 1, 2);
    expect(buildPreferences()).toEqual({ keepPauses: true, wordsPerCaption: 2 });
  });
});
