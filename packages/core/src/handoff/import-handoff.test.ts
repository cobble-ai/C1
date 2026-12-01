import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveTakeBoard } from "../captions/take-board";
import { undoAgentTakeBoardChange } from "../captions/take-board";
import { importCobbleHandoff } from "./import-handoff";

const example = JSON.parse(readFileSync(new URL("./cobble-handoff.example.json", import.meta.url), "utf8"));
const HASH = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

describe("Cobble handoff", () => {
  it("keeps the phone's chosen take, order, and caption style", () => {
    const result = importCobbleHandoff(example, [{ id: "media-1", name: "IMG_1042.MOV", sha256: HASH }]);
    expect(result.ok).toBe(true);
    expect(result.captions).toEqual({ style: "bold", wordsPerCaption: 3 });
    const shown = resolveTakeBoard(result.lines, result.board);
    expect(shown.map((line) => line.chosen.id)).toEqual(["screen-full"]);
    expect(shown[0].chosenBy).toBe("manual");
    expect(shown[0].chosen.words.map((word) => word.text).join(" ")).toBe("The camera has a bright screen.");
    expect(undoAgentTakeBoardChange(result.board)).toEqual({ ok: false, reason: "manual" });
  });

  it("does not invent a file that is missing or has a different checksum", () => {
    const missing = importCobbleHandoff(example, []);
    expect(missing.ok).toBe(false);
    expect(missing.missing).toEqual(["IMG_1042.MOV"]);
    expect(missing.lines).toEqual([]);
    const different = importCobbleHandoff(example, [{ id: "media-1", name: "IMG_1042.MOV", sha256: "b".repeat(64) }]);
    expect(different.ok).toBe(false);
    expect(different.problems.some((problem) => problem.includes("checksum"))).toBe(true);
  });
});
