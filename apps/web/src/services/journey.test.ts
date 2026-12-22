import { beforeEach, describe, expect, it } from "vitest";
import { journeyOf, lastExport, myNumbers, noteExport, noteNewVideo, noteScriptDone, noteStart, numbersFile, previousExport, saveNumber, saveVsLast } from "./journey";

beforeEach(() => localStorage.clear());

describe("the journey", () => {
  it("keeps how a video started, once", () => {
    noteStart("a", "plan");
    noteStart("a", "filmed");
    expect(journeyOf("a").start).toBe("plan");
  });

  it("keeps the first time the script was done and New video was opened", () => {
    noteScriptDone("a", 100);
    noteScriptDone("a", 200);
    noteNewVideo("a", 300);
    noteNewVideo("a", 400);
    expect(journeyOf("a")).toMatchObject({ scriptDoneAt: 100, newVideoAt: 300 });
  });

  it("lists exports newest first", () => {
    noteExport("a", { at: 1, file: "one.mp4", delivery: "download", seconds: 30 });
    noteExport("a", { at: 2, file: "two.mp4", delivery: "download", seconds: 31 });
    expect(lastExport("a")?.file).toBe("two.mp4");
  });
});

describe("my numbers", () => {
  it("saves the answer with the video's length and the time from New video to export, measured here", () => {
    noteNewVideo("a", 0);
    noteExport("a", { at: 12.5 * 60_000, file: "a.mp4", delivery: "download", seconds: 47.04 });
    const entry = saveNumber("a", "much-faster", Date.UTC(2027, 0, 5));
    expect(entry).toEqual({ date: "2027-01-05T00:00:00.000Z", projectId: "a", videoSeconds: 47, minutesNewVideoToExport: 12.5, answer: "much-faster" });
  });

  it("says null when New video was never opened", () => {
    noteExport("b", { at: 1000, file: "b.mp4", delivery: "download", seconds: 10 });
    expect(saveNumber("b", "slower").minutesNewVideoToExport).toBeNull();
  });

  it("answering again for the same export replaces the answer", () => {
    noteExport("a", { at: 1000, file: "a.mp4", delivery: "download", seconds: 10 });
    saveNumber("a", "slower", 2000);
    saveNumber("a", "a-bit-faster", 3000);
    expect(myNumbers().map((n) => n.answer)).toEqual(["a-bit-faster"]);
  });

  it("exports as a small JSON file with no names or footage", () => {
    noteExport("a", { at: 1000, file: "My secret launch.mp4", delivery: "download", seconds: 10 });
    saveNumber("a", "about-the-same", 2000);
    const file = numbersFile(myNumbers(), Date.UTC(2027, 0, 6));
    const parsed = JSON.parse(file);
    expect(parsed).toMatchObject({ app: "Cobble", kind: "my-numbers", version: 1, exportedAt: "2027-01-06T00:00:00.000Z" });
    expect(parsed.videos).toHaveLength(1);
    expect(Object.keys(parsed.videos[0]).sort()).toEqual(["answer", "date", "minutesNewVideoToExport", "projectId", "videoSeconds"]);
    expect(file).not.toContain("secret");
  });
});

describe("was this one faster than the last? (prompt 21)", () => {
  it("saves the answer next to the other numbers, and Export my numbers includes it", () => {
    noteExport("a", { at: 1000, file: "a.mp4", delivery: "download", seconds: 30 });
    noteNewVideo("b", 5000);
    noteExport("b", { at: 5000 + 20 * 60_000, file: "b.mp4", delivery: "download", seconds: 48.2 });
    saveVsLast("b", "faster", Date.UTC(2027, 0, 5));
    const parsed = JSON.parse(numbersFile(myNumbers(), Date.UTC(2027, 0, 6)));
    expect(parsed.version).toBe(1);
    expect(parsed.videos).toEqual([{ date: "2027-01-05T00:00:00.000Z", projectId: "b", videoSeconds: 48.2, minutesNewVideoToExport: 20, vsLast: "faster" }]);
  });

  it("answering again replaces it, and keeps the other answer for the same export", () => {
    noteExport("b", { at: 1000, file: "b.mp4", delivery: "download", seconds: 10 });
    saveNumber("b", "a-bit-faster", 2000);
    saveVsLast("b", "slower", 3000);
    saveVsLast("b", "about-the-same", 4000);
    expect(myNumbers()).toHaveLength(1);
    expect(myNumbers()[0]).toMatchObject({ answer: "a-bit-faster", vsLast: "about-the-same" });
  });

  it("keeps entries saved before it valid", () => {
    localStorage.setItem("cobble-numbers", JSON.stringify([{ date: "2026-12-01T00:00:00.000Z", projectId: "old", videoSeconds: 30, minutesNewVideoToExport: null, answer: "slower" }]));
    noteExport("b", { at: Date.UTC(2026, 11, 20), file: "b.mp4", delivery: "download", seconds: 10 });
    saveVsLast("b", "faster", Date.UTC(2026, 11, 21));
    expect(myNumbers().map((n) => [n.projectId, n.answer, n.vsLast])).toEqual([["old", "slower", undefined], ["b", undefined, "faster"]]);
  });
});

describe("the video before this one", () => {
  it("is another project's newest export before this one's", () => {
    noteExport("a", { at: 1000, file: "a.mp4", delivery: "download", seconds: 30 });
    noteExport("c", { at: 9000, file: "c.mp4", delivery: "download", seconds: 30 });
    noteExport("b", { at: 5000, file: "b.mp4", delivery: "download", seconds: 30 });
    expect(previousExport("b")?.projectId).toBe("a");
    expect(previousExport("a")).toBeUndefined();
    // Not exported yet: the newest of the others.
    expect(previousExport("new")?.projectId).toBe("c");
    expect(previousExport(undefined)?.projectId).toBe("c");
  });
});
