import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planKeyFromFirstCut, runPlanShoot, wrapFirstCutManifest, type PlanKey, type ShootManifest } from "../../../../eval/plan-score";

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../../../eval/${path}`, import.meta.url), "utf8"));

/**
 * The plan matcher against the committed answer keys (prompt 11, part 5). The manifests are what `say` produced when
 * the shoots were generated; the transcript is each spoken piece's words spread over the piece.
 * Bar: at least 95% of lines right (keeper used, or correctly Missing) on the plan shoot, 85% on the eval shoots.
 */
describe("plan matcher on the plan shoot", () => {
  const key = read("plan-shoot/key.json") as PlanKey;
  const manifest = read("plan-shoot/manifest.json") as ShootManifest;
  const score = runPlanShoot(key, manifest);

  it("reaches the bar", () => {
    expect(score.correct).toBeGreaterThanOrEqual(0.95);
  });

  it("gives the key's status, attempt and picture for every line, and lists the aside clip as Unused", () => {
    expect(score.perLine.map((l) => [l.line, l.status, l.chosen])).toEqual(key.expected.map((e) => [e.line, e.status, e.keeper]));
    expect(score.spanPrecision).toBe(1);
    expect(score.spanRecall).toBe(1);
    expect(score.pictures).toBe(1);
    expect(score.unusedOk).toBe(true);
  });
});

describe("plan matcher on the scripted eval shoots", () => {
  for (const id of ["scripted-desk", "retakes"]) {
    it(`${id}: every line uses the key's keeper`, () => {
      const key = planKeyFromFirstCut(read(`shoots/${id}.json`));
      const manifest = wrapFirstCutManifest(id, read(`plan-shoot/first-cut/${id}.manifest.json`));
      const score = runPlanShoot(key, manifest);
      expect(score.correct).toBeGreaterThanOrEqual(0.85);
      expect(score.perLine.map((l) => l.chosen)).toEqual(key.expected.map((e) => e.keeper));
    });
  }
});
