/**
 * Runs the plan matcher on a plan and transcripts from anywhere (real footage included) and prints ONLY counts:
 * no words, no file names, no text from the plan.
 *
 *   cd packages/agent-bridge && node node_modules/tsx/dist/cli.mjs ../../eval/plan-match-run.ts <plan.txt> <transcripts.json> [picks.json]
 *
 * plan.txt          anything the Plan screen's paste reads (a Cobble plan block, a table, a list, a chat answer).
 * transcripts.json  either { "<clip name>": [{ text, start, end }, ...] } (eval/plan-whisper.ts writes this), or
 *                   { "clips": [{ "name": "...", "words": [...], "duration": 12.3, "kind": "talking"|"screen"|"broll" }] }.
 *                   Kind, when absent, comes from detectClipKind (speech over 30% of the length → Talking;
 *                   "Screen Recording" in the name → Screen; otherwise B-roll). Duration, when absent, is the last
 *                   word's end plus a second.
 * picks.json        optional { "<line label: Hook, 1, 2, …, End>": "<clip name>" }: prints how many lines chose that clip.
 */
import { readFileSync } from "node:fs";
import { detectClipKind } from "../packages/core/src/video-plan/plan-kinds";
import { matchCounts, matchPlan, type MatchClip } from "../packages/core/src/video-plan/plan-match";
import type { TimedWord } from "../packages/core/src/video-plan/plan-match-normalise";
import { parsePlanText } from "../packages/core/src/video-plan/plan-parse";
import { lineLabels } from "../packages/core/src/video-plan/plan-state";
import type { ClipKind } from "../packages/core/src/video-plan/plan-types";

const [planPath, transcriptsPath, picksPath] = process.argv.slice(2);
if (!planPath || !transcriptsPath) {
  console.error("Usage: plan-match-run.ts <plan.txt> <transcripts.json> [picks.json]");
  process.exit(2);
}

interface ClipIn {
  name: string;
  words?: TimedWord[];
  duration?: number;
  kind?: ClipKind;
}

const raw = JSON.parse(readFileSync(transcriptsPath, "utf8"));
const list: ClipIn[] = Array.isArray(raw?.clips)
  ? raw.clips.map((c: ClipIn & { mediaId?: string }) => ({ ...c, name: c.name ?? c.mediaId }))
  : Object.entries(raw as Record<string, TimedWord[]>).map(([name, words]) => ({ name, words }));

const clips: MatchClip[] = list.map((c, order) => {
  const words = (c.words ?? []).filter((w) => w && typeof w.text === "string" && Number.isFinite(w.start) && Number.isFinite(w.end));
  const duration = c.duration ?? (words.length ? words[words.length - 1].end + 1 : 1);
  const kind = c.kind ?? detectClipKind({ name: c.name, duration, hasSound: words.length > 0, words })?.kind ?? "broll";
  return { mediaId: c.name, name: c.name, kind, duration, order, ...(kind === "talking" ? { words } : {}) };
});

const parsed = parsePlanText(readFileSync(planPath, "utf8"));
const lines = parsed.plan.lines;
const started = Date.now();
const { matches, unused } = matchPlan({ lines, clips });
const seconds = (Date.now() - started) / 1000;
const counts = matchCounts(matches);
const pictures = matches.filter((m) => m.pictureStatus);
const count = (status: string) => pictures.filter((m) => m.pictureStatus === status).length;

const out: Record<string, unknown> = {
  lines: lines.length,
  clips: { total: clips.length, talking: clips.filter((c) => c.kind === "talking").length, screen: clips.filter((c) => c.kind === "screen").length, broll: clips.filter((c) => c.kind === "broll").length },
  status: { matched: matches.filter((m) => m.status === "matched").length, choose: matches.filter((m) => m.status === "choose").length, missing: matches.filter((m) => m.status === "missing").length },
  bottomBar: counts,
  pictures: { lines: pictures.length, matched: count("matched"), suggested: count("suggested"), needsPick: count("needs-pick") },
  unusedClips: unused.length,
  unsureWhileReadingPlan: parsed.unsure.length,
  matchSeconds: Math.round(seconds * 100) / 100,
};

if (picksPath) {
  const picks = JSON.parse(readFileSync(picksPath, "utf8")) as Record<string, string>;
  const labels = lineLabels(lines);
  let named = 0;
  let agree = 0;
  labels.forEach((label, i) => {
    const want = picks[label] ?? picks[label.toLowerCase()];
    if (!want) return;
    named++;
    const m = matches[i];
    if (m.speech && m.speech.mediaId === want) agree++;
  });
  out.picks = { named, agree };
}

console.log(JSON.stringify(out, null, 2));
