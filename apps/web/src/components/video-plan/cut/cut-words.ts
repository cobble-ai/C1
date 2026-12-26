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
    "I need Claude to watch it. Connect Claude first.": t("I need Claude to watch it. Connect Claude first."),
    "I need Claude for that. Connect Claude first, or change it by hand.": t("I need Claude for that. Connect Claude first, or change it by hand."),
    "I'm busy with something else. Try again when I've finished.": t("I'm busy with something else. Try again when I've finished."),
    "Open that video first.": t("Open that video first."),
    "I can't read that file.": t("I can't read that file."),
    "That one has no picture. Try a video or a photo.": t("That one has no picture. Try a video or a photo."),
    "That line is not in the video any more. Your file is in the library.": t("That line is not in the video any more. Your file is in the library."),
    "That moment is not in the cut any more. Run it again.": t("That moment is not in the cut any more. Run it again."),
    "You changed the cut after this fix. Undo those changes first, with Undo in the top bar.": t("You changed the cut after this fix. Undo those changes first, with Undo in the top bar."),
    "That part could not be cut. Nothing changed. Try it by hand on the timeline.": t("That part could not be cut. Nothing changed. Try it by hand on the timeline."),
    "No clip on the timeline has sound.": t("No clip on the timeline has sound."),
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

/**
 * The errors the plan screens show, in the person's language. The messages come from the plan modules (and, for the
 * agent, in English), so each known one is looked up here with a literal key. An unknown one is shown as it is.
 */
export function errorText(t: T, message: string): string {
  const known: Record<string, string> = {
    "I need Claude to watch it. Connect Claude first.": t("I need Claude to watch it. Connect Claude first."),
    "I need Claude for that. Connect Claude first, or change it by hand.": t("I need Claude for that. Connect Claude first, or change it by hand."),
    "I'm busy with something else. Try again when I've finished.": t("I'm busy with something else. Try again when I've finished."),
    "That moment is not in the cut any more. Run it again.": t("That moment is not in the cut any more. Run it again."),
    "You changed the cut after this fix. Undo those changes first, with Undo in the top bar.": t("You changed the cut after this fix. Undo those changes first, with Undo in the top bar."),
    "No clip on the timeline has sound.": t("No clip on the timeline has sound."),
    "That clip is no longer in the project. Pick another clip.": t("That clip is no longer in the video. Pick another clip."),
    "No sentences were found in the clips yet. Wait for them to be transcribed, then try again.": t("No sentences were found in the clips yet. Wait for them to be transcribed, then try again."),
    "A build is already running. Wait for it to finish, then try again.": t("A build is already running. Wait for it to finish, then try again."),
    "Open a project first, then try again.": t("Open a video first, then try again."),
    "This project has no plan yet. Make one on the Plan screen first.": t("This video has no plan yet. Make one on the Plan screen first."),
    "This project has no plan. Make one on the Plan screen first.": t("This video has no plan. Make one on the Plan screen first."),
    "No clip matches a line of the plan yet. Add footage, or match clips on the Plan screen.": t("No clip matches a line of the plan yet. Add footage, or match clips on the Plan screen."),
    "That question is no longer open. Look at the cut to see what was used.": t("That question is no longer open. Look at the cut to see what was used."),
    "That is not one of the options. Pick one of the buttons.": t("That is not one of the options. Pick one of the buttons."),
    "That change is not in the list any more. Reopen the check to see the current list.": t("That change is not in the list any more. Reopen the check to see the current list."),
    "The plan did not change. Try again.": t("The plan did not change. Try again."),
    "The line was not removed. Try again.": t("The line was not removed. Try again."),
  };
  return known[message] ?? message;
}

export interface StageRow {
  readonly key: string;
  readonly text: string;
  readonly state: "done" | "now" | "later";
}

const ORDER = ["match", "pick", "look", "layouts", "captions", "check"] as const;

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
    { key: "look", text: t("Chose what to show on each line"), state: state(2) },
    {
      key: "layouts",
      text: progress.stage === "layouts" && progress.lineIndex > 0 ? t("Building layouts (line {k} of {n})", { k: String(progress.lineIndex), n: String(n) }) : t("Building layouts"),
      state: state(3),
    },
    { key: "captions", text: t("Captions in your style"), state: state(4) },
    { key: "check", text: t("Checking the cut against your plan"), state: state(5) },
  ];
}

/** One short line for the project card on Home. */
export function cardLine(t: T, progress: BuildProgress): string {
  if (progress.stage === "done") return t("Cut ready");
  if (progress.stage === "failed") return t("The cut was not built");
  if (progress.stage === "layouts" && progress.lineIndex > 0) return t("Making the cut, line {k} of {n}", { k: String(progress.lineIndex), n: String(progress.lineCount) });
  return t("Making the cut");
}
