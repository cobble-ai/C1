/** Prompt 31, taste that sticks: one line in the person's style, or this video only; and the two small questions. */
import { beforeEach, describe, expect, it } from "vitest";
import { deleteStyleNote, forgetStyleNotes, tasteNotes } from "../style-notes";
import { closeSmallAsk, offerSmallAsk, useSmallAsk, wasAsked } from "../../stores/small-ask-store";
import { useInspirationStore } from "../../stores/inspiration-store";
import { keepTaste, setTasteHere, tasteAlways, tasteForNow, tasteHere, tasteWords } from "./taste-lines";

const project = (id: string) => ({ id }) as Parameters<typeof tasteForNow>[0];
beforeEach(() => { localStorage.clear(); forgetStyleNotes(); useSmallAsk.setState({ ask: null }); });

describe("a correction that sticks", () => {
  it("Always is a line every video follows, that can be read and deleted", () => {
    expect(keepTaste("slower", "one")).toMatch(/^You like it slow/);
    expect(tasteAlways()).toEqual(["slower"]);
    expect(tasteForNow(project("another")).pace).toBe(1.5);
    expect(tasteWords("another")).toMatch(/^Always: You like it slow/);
    const [note] = tasteNotes();
    expect(note.text).toMatch(/^You like it slow/);
    deleteStyleNote(note.id);
    expect(tasteForNow(project("another"))).toEqual({});
  });
  it("Just this video stays with the video", () => {
    setTasteHere("one", "no-text");
    expect(tasteForNow(project("one"))).toMatchObject({ noText: true, graphicWords: 0 });
    expect(tasteForNow(project("two"))).toEqual({});
    expect(tasteAlways()).toEqual([]);
  });
  it("takes a reel's rhythm once its pacing was asked for, also when the plan needs no change", () => {
    useInspirationStore.setState({ items: [{ id: "reel", card: { cutsPerMinute: 40, broll: 0.7 } }] as never });
    const matched = (proposals: Array<{ status: string }>) => tasteForNow({ id: "one", videoPlan: { pacing: { reelId: "reel", proposals } } } as never);
    expect(matched([])).toEqual({ stillShot: 2.4, broll: 0.7 });
    expect(matched([{ status: "accepted" }, { status: "declined" }])).toEqual({ stillShot: 2.4, broll: 0.7 });
    expect(matched([{ status: "open" }])).toEqual({});
  });
  it("the newest wins over what it contradicts, and this video over always", () => {
    keepTaste("slower", "one");
    keepTaste("faster", "one");
    expect(tasteAlways()).toEqual(["faster"]);
    setTasteHere("one", "more-broll");
    setTasteHere("one", "no-broll");
    expect(tasteHere("one")).toEqual(["no-broll"]);
    keepTaste("more-broll", "two");
    expect(tasteForNow(project("one"))).toMatchObject({ noBroll: true, broll: 0 });
  });
});

describe("the small questions", () => {
  const ask = { projectId: "one", kind: "footage", lineId: "a", what: "a screen recording of the app" } as const;
  it("come one at a time, and never twice", () => {
    expect(offerSmallAsk(ask)).toBe(true);
    expect(offerSmallAsk({ projectId: "one", kind: "taste", about: "slower" })).toBe(false);
    closeSmallAsk(ask);
    expect(useSmallAsk.getState().ask).toBeNull();
    expect(wasAsked(ask)).toBe(true);
    expect(offerSmallAsk({ ...ask, what: "A screen recording of the app" })).toBe(false);
    expect(offerSmallAsk({ projectId: "one", kind: "taste", about: "slower" })).toBe(true);
  });
});
