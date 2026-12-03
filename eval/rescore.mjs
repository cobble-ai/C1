/**
 * Scores saved runs again from their states.json, with the scorer as it is now.
 *
 *   COBBLE_SHOOTS=<dir> node eval/rescore.mjs r1 [r2 ...]
 *
 * Prints one line per shoot. Does not change score.json.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreRun } from "./snap.ts";

const shoots = process.env.COBBLE_SHOOTS;
for (const round of process.argv.slice(2)) {
  for (const shoot of ["retakes", "scripted-desk", "unscripted-walk", "kettle"]) {
    const dir = fileURLToPath(new URL(`./runs/${round}/${shoot}/`, import.meta.url));
    if (!existsSync(join(dir, "states.json"))) continue;
    const states = JSON.parse(readFileSync(join(dir, "states.json"), "utf8"));
    const saved = JSON.parse(readFileSync(join(dir, "score.json"), "utf8"));
    const key = JSON.parse(readFileSync(new URL(`./shoots/${shoot}.json`, import.meta.url), "utf8"));
    const manifest = JSON.parse(readFileSync(join(shoots, shoot, "manifest.json"), "utf8"));
    const result = scoreRun(states, manifest, key, saved.exportNames ?? [], shoot);
    const parts = Object.entries(result.score).map(([name, value]) => `${name} ${Number(value).toFixed(2)}`).join(", ");
    console.log(`${round} ${shoot}: ${parts} | ${result.followUps.map((check) => `${check.id} ${check.pass ? "pass" : "FAIL"}`).join(", ")}`);
  }
}
