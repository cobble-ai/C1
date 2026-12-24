/**
 * review_cut, watch_cut, measure_sound and fix_finding: Check the cut for the agent. The same review the person sees
 * in the panel, in words: nothing here has findings or numbers of its own.
 */
import { momentText, REVIEW_LENSES, SOUND_TARGET, type Closeness, type Finding, type ReviewLens, type SoundReport } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { contentSeconds, measureCutSound } from "../cut-review/sound";
import { gatherWatch } from "../cut-review/first-watch-run";
import { findingById, fixFinding, NO_REEL, openOf, openReview, placedNow, reviewRunning, RUN_ORDER, runReview, setCloseness, useReview } from "../cut-review/review-store";
import { comparableReels } from "../video-plan/pacing";
import { LENS_NAME } from "../components/video-plan/check/finding-words";
import type { AgentResult } from "./session";
import { offScreen, rememberVersion } from "./version-timeline";
import { REVIEW_TOOLS } from "./review-tool-names";

export { REVIEW_TOOLS };

const fail = (text: string): AgentResult => ({ text, isError: true });
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const message = (error: unknown) => (error instanceof Error ? error.message : "It stopped. Try again.");
const project = () => useProjectStore.getState().project;

export async function handleReviewTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (!useProjectStore.getState().hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  if (offScreen()) return fail("Not done. The review looks at the version on screen. Bring that version to the front with switch_version, or leave versionId out.");
  if (!(contentSeconds(project()) > 0)) return fail("Not done. There is no cut on the timeline yet, so there is nothing to check.");
  if (tool === "review_cut") return review(input);
  if (tool === "watch_cut") return watch();
  if (tool === "measure_sound") return sound();
  if (tool === "fix_finding") return fix(str(input.id));
  return fail(`Not done. Unknown tool ${tool}.`);
}

const FIX_WORDS: Record<NonNullable<Finding["fix"]>["kind"], string> = {
  "even-out": "evens out the volume",
  "stop-clipping": "stops the clipping",
  "lower-music": "lowers the music under the voice",
  trim: "cuts that stretch out",
  plan: "follows the plan there",
  ask: "needs judgement: it tells you what to look at",
};

function row(finding: Finding): string {
  const now = placedNow(finding) ?? finding;
  const when = `${momentText(now.at)}${now.end === undefined ? "" : `–${momentText(now.end)}`}`;
  return `- ${finding.id} at ${when}${finding.top ? " (the one that matters most)" : ""}: ${finding.text}${finding.detail ? ` ${finding.detail}` : ""}${finding.fix ? ` Fix: ${FIX_WORDS[finding.fix.kind]}.` : ""}`;
}

async function review(input: Record<string, unknown>): Promise<AgentResult> {
  openReview();
  if (reviewRunning()) return fail("Not done. Check the cut is already running. Wait for it to finish.");
  const lens = str(input.lens) ?? "all";
  if (lens !== "all" && !(REVIEW_LENSES as readonly string[]).includes(lens)) return fail("Not done. lens is all, plan, sound, inspiration or viewer.");
  const reelId = str(input.reelId);
  if (reelId) {
    if (!comparableReels().some((reel) => reel.id === reelId)) return fail(`Not done. There is no studied reel ${reelId}. Studied: ${comparableReels().map((reel) => reel.id).join(", ") || "none"}.`);
    useReview.setState({ reelId, comparison: null });
  }
  const closeness = str(input.closeness);
  if (closeness === "loose" || closeness === "close" || closeness === "beat") setCloseness(closeness as Closeness);
  const lenses: ReviewLens[] = (lens === "all" ? [...RUN_ORDER] : [lens as ReviewLens]).filter((item) => item !== "plan" || project().videoPlan);
  if (!lenses.length) return fail("Not done. This video has no plan to check against. The other lenses work without one.");
  if (!(await runReview(lenses))) return fail("Not done. The check did not run. Wait a moment, then try again.");
  const state = useReview.getState();
  const parts: string[] = [];
  let open = 0;
  let fixed = 0;
  let counted = false;
  for (const item of lenses) {
    const own = state.lenses[item];
    if (own.status !== "done") {
      parts.push(`${LENS_NAME[item]}: not checked. ${own.error === NO_REEL ? `${NO_REEL} The person can study one on the Inspiration screen.` : own.error ?? "It was stopped."}`);
      continue;
    }
    const found = openOf(item, state);
    open += found.length;
    if (own.counts) { counted = true; fixed += own.counts.fixed; }
    const ignored = own.findings.filter((finding) => finding.id in state.ignored).length;
    const head = [`${LENS_NAME[item]}: ${found.length ? `${found.length} open` : "nothing found"}${ignored ? `, ${ignored} ignored by the person` : ""}.`];
    if (item === "viewer" && state.watch) head.push(`First watch (one read, not a prediction): “${state.watch.watch.about}”${state.watch.meant ? ` The brief's angle: “${state.watch.meant}”${state.watch.matches === true ? " The same idea." : state.watch.matches === false ? " Not the same idea." : ""}` : ""}`);
    if (item === "inspiration" && state.comparison) head.push(`How close: ${state.closeness}. Compared with reel ${state.comparison.reelId}.`);
    parts.push([head.join(" "), ...found.map(row)].join("\n"));
  }
  const total = counted ? `${fixed} fixed, ${open} left.` : open ? `${open} open.` : lenses.every((item) => state.lenses[item].status === "done") ? "Nothing left to fix. Ready to export." : "Nothing open in what was checked.";
  return {
    text: [
      `Done. Checked the cut. ${total}`,
      ...parts,
      "Everything above is also in Check the cut and on the timeline, where the person can press Fix or Ignore. Change nothing until they accept one; then fix_finding with its id, one at a time. Say times and numbers as given, add none, and never predict views or retention. None of this stops an export.",
    ].join("\n"),
  };
}

async function watch(): Promise<AgentResult> {
  try {
    const state = openReview();
    const { pack, images } = await gatherWatch(project(), state.sound);
    const { watchText } = await import("@openreel/core");
    return { text: `What a first-time viewer gets, and nothing else.\n\n${watchText(pack)}`, images };
  } catch (error) {
    return fail(`Not done. ${message(error)}`);
  }
}

export function soundWords(report: SoundReport): string {
  const t = SOUND_TARGET;
  const span = (at: { start: number; end: number }) => `${at.start.toFixed(1)}–${at.end.toFixed(1)} s`;
  return [
    report.lufs === null ? "Overall: silent." : `Overall loudness ${report.lufs} LUFS (target ${t.lufs}, plus or minus ${t.tolerance}). True peak ${report.truePeak} dBTP (keep under ${t.truePeak}).`,
    report.clipping.length ? `Clipping: ${report.clipping.map((c) => `${span(c)} (peak ${c.truePeak} dBTP${c.source ? ", already in the recording" : ""})`).join("; ")}.` : "Clipping: none.",
    `Clips: ${report.clips.map((c) => `${c.id} (${c.role}) ${span(c)} ${c.lufs === null ? "silent" : `${c.lufs} LUFS`}`).join("; ")}.`,
    report.music.length ? `Voice over music: ${report.music.map((m) => `${m.voiceOver} dB at ${m.at.toFixed(1)} s`).join("; ")} (at least ${t.musicUnder}).` : "Voice over music: no music under the voice.",
    report.lead > t.silence ? `The first word starts at ${report.lead} s.` : "",
    report.silences.length ? `Silences over ${t.silence} s: ${report.silences.map(span).join("; ")}.` : `Silences over ${t.silence} s: none.`,
    report.noise ? `Noise between words: ${report.noise.dbfs} dBFS, ${report.noise.under} dB under the voice (at least ${t.noiseUnder}).` : "Noise: no gap long enough to hear it in.",
  ].filter(Boolean).join("\n");
}

async function sound(): Promise<AgentResult> {
  try {
    openReview();
    const report = await measureCutSound(project());
    return { text: `Measured on the export's own mix.\n${soundWords(report)}` };
  } catch (error) {
    return fail(`Not done. ${message(error)}`);
  }
}

async function fix(id: string | undefined): Promise<AgentResult> {
  if (!id) return fail("Not done. Pass the finding's id, as review_cut gave it.");
  openReview();
  const finding = findingById(id);
  if (!finding) return fail("Not done. There is no finding with that id. Call review_cut for the current ones.");
  let request = "";
  const made = await fixFinding(id, (words) => { request = words; });
  if (!made.ok) return fail(`Not done. ${made.error}`);
  if (made.fixed.kind === "asked") return { text: `Nothing was changed yet: this one needs judgement. ${request} Use the edit tools, say what you changed, and let them run the check again.` };
  rememberVersion();
  const { before, after, unit } = made.fixed;
  return { text: `Done. Fixed “${finding.text}”${before !== undefined && after !== undefined ? ` Before ${before} ${unit}, now ${after} ${unit}, measured again.` : ""} One undo step.` };
}
