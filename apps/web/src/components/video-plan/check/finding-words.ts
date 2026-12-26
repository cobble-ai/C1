/**
 * A finding in the person's language. The measured ones are said again from their kind and numbers; the first watch is
 * Claude's own words, so it stays as it was written. The core's English is the fallback.
 */
import { momentText, type Finding, type ReviewLens } from "@openreel/core";
import type { LensStep } from "../../../cut-review/review-store";
import { itemHeading, itemPlanCut, type T } from "./check-words";
import { usePlanCheck } from "../../../video-plan/plan-check-store";

export const LENS_NAME: Record<ReviewLens, string> = { plan: "Plan", inspiration: "Inspiration", viewer: "As a viewer", sound: "Sound" };

export function lensName(t: T, lens: ReviewLens): string {
  return { plan: t("Plan"), inspiration: t("Inspiration"), viewer: t("As a viewer"), sound: t("Sound") }[lens];
}

/** What a lens is doing now, for the working line. */
export function stepText(t: T, step: LensStep | undefined): string {
  switch (step) {
    case "plan": return t("Comparing the cut with your plan");
    case "mix": return t("Listening to the whole mix");
    case "voice": return t("Listening to the voice");
    case "music": return t("Listening to the music");
    case "peaks": return t("Looking for crackles");
    case "compare": return t("Measuring your cut against the reel");
    case "frames": return t("Taking frames from the cut");
    case "watching": return t("Watching it for the first time");
    case "comparing": return t("Comparing it with what you meant");
    default: return t("Checking…");
  }
}

export function findingText(t: T, finding: Finding): string {
  const p = finding.params ?? {};
  if (finding.lens === "sound") {
    switch (finding.kind) {
      case "too-quiet": return t("The whole video is quiet ({off} dB under the target).", { off: p.off });
      case "too-loud": return t("The whole video is loud ({off} dB over the target).", { off: p.off });
      case "jump": {
        const much = p.size === "much";
        const quieter = p.direction === "quieter";
        const params = { at: p.at, diff: p.diff };
        if (p.side === "before") {
          return much
            ? quieter ? t("The clip at {at} is much quieter than the one before it ({diff} dB).", params) : t("The clip at {at} is much louder than the one before it ({diff} dB).", params)
            : quieter ? t("The clip at {at} is quieter than the one before it ({diff} dB).", params) : t("The clip at {at} is louder than the one before it ({diff} dB).", params);
        }
        return much
          ? quieter ? t("The clip at {at} is much quieter than the one after it ({diff} dB).", params) : t("The clip at {at} is much louder than the one after it ({diff} dB).", params)
          : quieter ? t("The clip at {at} is quieter than the one after it ({diff} dB).", params) : t("The clip at {at} is louder than the one after it ({diff} dB).", params);
      }
      case "clipping": return t("The sound at {at} is too loud and crackles.", { at: p.at });
      case "clipping-recorded": return t("The sound at {at} was recorded too loud and crackles.", { at: p.at });
      case "music": return Number(p.under) <= 0 ? t("The music at {at} is as loud as your voice, or louder.", { at: p.at }) : t("The music at {at} is close to the volume of your voice ({under} dB under it).", { at: p.at, under: p.under });
      case "lead": return t("Nothing is said for the first {seconds} s.", { seconds: p.seconds });
      case "silence": return t("There is a silence of {seconds} seconds at {at}.", { seconds: p.seconds, at: p.at });
      case "noise": return t("There is a noticeable noise behind the voice ({under} dB under it).", { under: p.under });
      default: return finding.text;
    }
  }
  if (finding.lens === "inspiration") {
    const both = { yours: p.yours, theirs: p.theirs };
    switch (finding.kind) {
      case "hook": return t("Your hook ends at {yours} s; theirs ends at about {theirs} s.", both);
      case "first-cut": return p.never ? t("Your picture never changes; theirs first cuts at {theirs} s.", both) : t("Your first cut comes at {yours} s; theirs at {theirs} s.", both);
      case "shots": return t("Your shots last {yours} s on average; theirs last {theirs} s.", both);
      case "pace": return t("You say {yours} words a second; they say {theirs}.", both);
      case "payoff": return t("Your payoff lands at {yoursAt} of {yoursOf}; theirs at {theirsAt} of {theirsOf}.", { yoursAt: p.yoursAt, yoursOf: p.yoursOf, theirsAt: p.theirsAt, theirsOf: p.theirsOf });
      case "broll": return t("Something other than you is on screen for {yours}% of the video; in theirs it is {theirs}%.", both);
      case "captions": return p.has === "theirs" ? t("You have no captions; they do.") : t("You have captions; they don't.");
      case "caption-words": return t("Your captions show {yours} words at once; theirs show {theirs}.", both);
      case "caption-place": return t("Your captions sit somewhere else in the picture than theirs.");
      case "length": return t("Your video runs {yoursOf}; theirs runs {theirsOf}.", { yoursOf: p.yoursOf, theirsOf: p.theirsOf });
      default: return finding.text;
    }
  }
  if (finding.lens === "plan") {
    const item = usePlanCheck.getState().items.find((entry) => `plan:${entry.id}` === finding.id);
    if (!item) return finding.text;
    const { plan, cut } = itemPlanCut(t, item);
    return `${itemHeading(t, item)}. ${t("Plan:")} ${plan} ${t("Cut:")} ${cut}`;
  }
  if (finding.kind.startsWith("taste-")) {
    const said = tasteText(t, finding);
    return said && p.more ? t("{text} It happens {n} more times.", { text: said, n: p.more }) : said ?? finding.text;
  }
  if (finding.kind.startsWith("made-")) {
    const made = { name: t(String(p.name)), at: p.at };
    switch (finding.kind) {
      case "made-broken": return t("{name}, at {at}: it does not draw, so nobody sees it.", made);
      case "made-small": return t("{name}, at {at}: “{words}” is too small to read on a phone.", { ...made, words: p.words });
      case "made-short": return t("{name}, at {at}: it is gone before it can be read twice.", made);
      case "made-face": return t("{name}, at {at}: it covers the speaker's face.", made);
    }
  }
  return finding.text;
}

/** What was measured about the look of a cut (prompt 31). */
function tasteText(t: T, finding: Finding): string | null {
  const p = finding.params ?? {};
  const words = String(p.words ?? "");
  switch (finding.kind.slice("taste-".length)) {
    case "short": return t("“{words}” holds still for {still} s. It needs {need} s.", { words, still: p.still, need: p.need });
    case "captions-under": return t("Captions and “{words}” at the same time: two things to read.", { words });
    case "graphic-words": return t("“{words}” has {count} words beside its number. {most} is enough.", { words, count: p.count, most: p.most });
    case "chart": return t("A chart for so few numbers is slower to read than the numbers.");
    case "early": return t("“{words}” shows {early} s before “{word}” is said, so it gives the point away.", { words, early: p.early, word: p.word });
    case "title-differs": return t("The title says “{words}” while you say something else.", { words });
    case "two-texts": return t("Two graphics are up at the same time.");
    case "still-shot": return t("Nothing new to see for {seconds} s.", { seconds: p.seconds });
    case "broll-short": return t("A picture that is up for {seconds} s is only a flash.", { seconds: p.seconds });
    case "talking-under": return t("You talk to the camera in this shot, but the voice says something else.");
    case "picture-early": return t("The picture comes {seconds} s before its words.", { seconds: p.seconds });
    case "face-cut": return t("The top of the head is out of the picture.");
    case "face-low": return t("The face sits low in the picture.");
    case "face-small": return t("The face is small, so on a phone nobody sees it.");
    case "face-large": return t("The face fills too much of the picture.");
    case "face-high": return t("The face is right at the top of the picture.");
    case "face-side": return t("The face is at the edge of the picture.");
    case "face-gone": return t("You're talking here, but your face can't be seen.");
    case "dark": return p.what === "face" ? t("The face is too dark to see.") : t("The shot is too dark to see.");
    case "enlarged": return t("This shot is blown up {times} times, so it looks soft.", { times: p.times });
    case "alike": return t("This cut goes to almost the same picture, so it looks like a mistake.");
    case "broll-little": return t("You're on screen almost the whole time. Show what you talk about on one more line.");
    case "broll-much": return t("You're hidden for {share}% of the video.", { share: p.share });
    case "unsafe": return t("Some words sit under the phone's own buttons.");
    default: return null;
  }
}

export function fixLabel(t: T, finding: Finding): string {
  switch (finding.fix?.kind) {
    case "even-out": return t("Even out the volume");
    case "stop-clipping": return t("Stop the clipping");
    case "lower-music": return t("Lower the music under the voice");
    case "trim": return finding.kind === "repeated" ? t("Cut the second one") : t("Trim this silence");
    case "plan": return t("Use the plan");
    default: return t("Fix it for me");
  }
}

/** "0:05" or "0:05–0:09". */
export const spanText = (finding: Finding): string => {
  const at = momentText(finding.at);
  const end = finding.end === undefined ? at : momentText(finding.end);
  return end === at ? at : `${at}–${end}`;
};
