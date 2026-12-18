/**
 * Prints the plan matcher's scores (eval/plan-score.ts) on the plan shoot and the scripted eval shoots.
 *
 *   cd packages/agent-bridge && node node_modules/tsx/dist/cli.mjs ../../eval/plan-score-run.ts [--detail]
 *
 * "manifest": the committed manifests' words (each spoken piece's words spread over the piece).
 * "whisper":  the on-device transcript, when eval/plan-whisper.ts has written one into the generated shoot
 *             (eval/runs/plan-shoot/, eval/runs/plan/shoots/<id>/; gitignored).
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { planKeyFromFirstCut, runPlanShoot, wrapFirstCutManifest, type PlanKey, type PlanScore, type ShootManifest } from "./plan-score";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const read = (path: string) => JSON.parse(readFileSync(here(path), "utf8"));
const detail = process.argv.includes("--detail");

const shoots: Array<{ key: PlanKey; manifest: ShootManifest; whisper: string }> = [
  { key: read("./plan-shoot/key.json"), manifest: read("./plan-shoot/manifest.json"), whisper: "./runs/plan-shoot/transcripts.whisper.json" },
  ...["scripted-desk", "retakes"].map((id) => ({
    key: planKeyFromFirstCut(read(`./shoots/${id}.json`)),
    manifest: wrapFirstCutManifest(id, read(`./plan-shoot/first-cut/${id}.manifest.json`)),
    whisper: `./runs/plan/shoots/${id}/transcripts.whisper.json`,
  })),
];

const pct = (n: number | null) => (n === null ? "-" : `${Math.round(n * 1000) / 10}%`);
function print(source: string, s: PlanScore) {
  console.log(
    `${s.shoot.padEnd(14)} ${source.padEnd(8)} correct ${pct(s.correct).padStart(6)}  precision ${pct(s.spanPrecision).padStart(6)}  recall ${pct(s.spanRecall).padStart(6)}  attempt ${pct(s.attemptChoice).padStart(6)}  status ${pct(s.statusAccuracy).padStart(6)}  pictures ${pct(s.pictures).padStart(6)}  unused ${s.unusedOk === null ? "-" : s.unusedOk ? "ok" : "WRONG"}`,
  );
  if (detail) for (const l of s.perLine) console.log(`    ${l.line.padEnd(10)} ${l.status.padEnd(8)} (key ${l.expectedStatus.padEnd(8)}) ${String(l.chosen).padEnd(20)} (key ${l.expectedKeeper})${l.correct ? "" : "  ✗"}`);
}

for (const shoot of shoots) {
  print("manifest", runPlanShoot(shoot.key, shoot.manifest));
  if (existsSync(here(shoot.whisper))) print("whisper", runPlanShoot(shoot.key, shoot.manifest, read(shoot.whisper)));
}
