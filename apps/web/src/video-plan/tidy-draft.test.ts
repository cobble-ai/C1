import { describe, expect, it } from "vitest";
import type { PlanLine } from "@openreel/core";
import { heardWords, notHeard } from "./tidy-draft";

const words = (text: string, from = 0) => text.split(" ").map((word, i) => ({ text: word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 }));
const line = (id: string, text: string) => ({ id, text, role: "line", layout: "face-close" }) as unknown as PlanLine;
const clips = [
  { id: "a", name: "a.mp4", kind: "talking", waiting: false, words: words("I made an app that waters your plants. It took me eleven days.") },
  { id: "b", name: "b.mp4", kind: "broll", waiting: false, words: words("Two hundred people asked for it.") },
] as never;

describe("putting the first draft in order", () => {
  it("sends what was said, clip by clip, each sentence once", () => {
    const text = heardWords([{ name: "a.mp4", words: [...words("It took me eleven days."), ...words("It took me eleven days.", 10)] }, { name: "quiet.mp4", words: [] }]);
    expect(text).toBe('- a.mp4: "It took me eleven days."');
  });

  it("finds the lines nobody said, and hears the ones said in a B-roll clip", () => {
    expect(notHeard([line("1", "It took me eleven days."), line("2", "Two hundred people asked for it."), line("3", "Plants everywhere are dying of thirst tonight.")], clips)).toEqual(["3"]);
  });

  it("a stumble that was tidied is still what they said", () => {
    expect(notHeard([line("1", "I made an app that waters plants.")], clips)).toEqual([]);
  });
});
