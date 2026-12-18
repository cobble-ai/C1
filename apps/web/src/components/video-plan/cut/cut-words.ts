/**
 * The words of the Making the cut screen that depend on a decision or a stage, in the person's language. Every key is
 * a literal so the i18n check sees it.
 */
import type { BuildProgress } from "../../../video-plan/plan-build-apply";
import type { PlanDecision } from "@openreel/core";

type T = (key: string, params?: Record<string, string | number>) => string;

/** "the hook", "line 2", "the end". */
export function lineName(t: T, label: string | number | undefined): string {
  if (label === "Hook") return t("the hook");
  if (label === "End") return t("the end");
  return t("line {n}", { n: String(label ?? "") });
}

function pictureName(t: T, name: string | number | undefined): string {
  if (name === "screen recording") return t("screen recording");
  if (name === "B-roll") return t("B-roll");
  return t("clip");
}

/** The question, at most 14 words. Falls back to the stored English for a kind this screen does not know. */
export function questionText(t: T, decision: PlanDecision): string {
  const p = decision.params ?? {};
  const line = lineName(t, p.line);
  if (decision.kind === "picture-longer") return t("The {name} for {line} runs {seconds} s longer. Which part?", { name: pictureName(t, p.name), line, seconds: String(p.seconds ?? "") });
  if (decision.kind === "picture-shorter") return t("The {name} for {line} is {seconds} s short. What fills the rest?", { name: pictureName(t, p.name), line, seconds: String(p.seconds ?? "") });
  if (decision.kind === "choose-clip") return t("Two clips fit {line}. Which one?", { line });
  return decision.question;
}

export function optionText(t: T, label: string): string {
  const known: Record<string, string> = {
    "Use the first part": t("Use the first part"),
    "Use the middle": t("Use the middle"),
    "Use the last part": t("Use the last part"),
    "Hold its last frame": t("Hold its last frame"),
    "Keep playing the clip past its part": t("Keep playing the clip past its part"),
    "End it early": t("End it early"),
    "End it early and show your face": t("End it early and show your face"),
    "The first clip": t("The first clip"),
    "The second clip": t("The second clip"),
  };
  return known[label] ?? label;
}

export interface StageRow {
  readonly key: string;
  readonly text: string;
  readonly state: "done" | "now" | "later";
}

const ORDER = ["match", "pick", "layouts", "captions", "check"] as const;

/** The five stages with ticks, worded for where the build is. */
export function stageRows(t: T, progress: BuildProgress): StageRow[] {
  const at = progress.stage === "done" ? ORDER.length : progress.stage === "failed" ? -1 : ORDER.indexOf(progress.stage);
  const state = (index: number): StageRow["state"] => (at === -1 ? "later" : index < at ? "done" : index === at ? "now" : "later");
  const n = progress.lineCount;
  return [
    { key: "match", text: t("Matched clips to your {count} lines", { count: String(n) }), state: state(0) },
    {
      key: "pick",
      text: progress.stage === "pick" && progress.waitingFor
        ? t("Waiting for {count} clips to finish transcribing", { count: String(progress.waitingFor) })
        : t("Kept the best clip for each line, cut the pauses"),
      state: state(1),
    },
    {
      key: "layouts",
      text: progress.stage === "layouts" && progress.lineIndex > 0 ? t("Building layouts (line {k} of {n})", { k: String(progress.lineIndex), n: String(n) }) : t("Building layouts"),
      state: state(2),
    },
    { key: "captions", text: t("Captions in your style"), state: state(3) },
    { key: "check", text: t("Checking the cut against your plan"), state: state(4) },
  ];
}

/** One short line for the project card on Home. */
export function cardLine(t: T, progress: BuildProgress): string {
  if (progress.stage === "done") return t("Cut ready");
  if (progress.stage === "failed") return t("The cut was not built");
  if (progress.stage === "layouts" && progress.lineIndex > 0) return t("Making the cut, line {k} of {n}", { k: String(progress.lineIndex), n: String(progress.lineCount) });
  return t("Making the cut");
}
