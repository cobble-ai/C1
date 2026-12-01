#!/usr/bin/env node
/**
 * Scores a first cut against eval/shoots/*.json.
 *
 * A live agent was NOT TESTED. It needs Cobble open, the speech model, and
 * a signed-in Claude Code. When you have that, point the agent at skill/SKILL.md
 * and write its result to eval/last-cut.json in the CutResult shape, then run:
 *
 *   node eval/run-first-cut.mjs eval/last-cut.json
 *
 * With no file, this checks the scorer against a perfect sample and exits 0.
 */
import { readFileSync } from "node:fs";
import { scoreCut } from "./score.ts";
// tsx resolves the TypeScript scorer. Node alone does not.

const key = JSON.parse(readFileSync(new URL("./shoots/retakes.json", import.meta.url), "utf8"));
const given = process.argv[2]
  ? JSON.parse(readFileSync(process.argv[2], "utf8"))
  : {
      order: key.order,
      chosen: Object.fromEntries(key.lines.map((line) => [line.id, line.keeper])),
      pausesCut: key.lines.filter((line) => line.pauseBefore).map((line) => line.id),
      captionWords: [2, 3, 2],
      versionChanges: { v2: key.versionChange },
    };

const score = scoreCut(key, given);
console.log(JSON.stringify({ shoot: key.id, score, liveAgent: process.argv[2] ? "scored from file" : "NOT TESTED" }, null, 2));
if (!process.argv[2]) console.log("NOT TESTED: no headless agent cut was run.");
