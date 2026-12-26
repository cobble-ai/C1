/**
 * The plan check in the person's language: each item's heading, "Plan: …" and "Cut: …", the summary line and the
 * marks. Every key is a literal so the i18n check sees it; the core's English (`item.plan`, `item.cut`) is the fallback.
 */
import { LAYOUT_NAMES, type CheckItem, type CheckSummary, type LayoutId, type LineMark } from "@openreel/core";
import { lineName, optionText, questionText } from "../cut/cut-words";

export type T = (key: string, params?: Record<string, string | number>) => string;

/** "The hook", "Line 2", "The end": a line's name at the start of a sentence. */
export function lineTitle(t: T, label: string | number | undefined): string {
  if (label === "Hook") return t("The hook");
  if (label === "End") return t("The end");
  return t("Line {n}", { n: String(label ?? "") });
}

/** What the plan row and the Plan tab show for a label: Hook, 1, 2, End. */
export function shortLabel(t: T, label: string): string {
  if (label === "Hook") return t("Hook");
  if (label === "End") return t("End");
  return label;
}

export function layoutText(t: T, layout: string | number | undefined): string {
  if (layout === "none") return t("Nothing on screen");
  if (layout === "unknown") return t("A layout of its own");
  const name = LAYOUT_NAMES[layout as LayoutId];
  if (!name) return String(layout ?? "");
  const names: Record<LayoutId, string> = {
    "face-close": t("Face, close-up"),
    "face-full": t("Face, full frame"),
    "face-top-screen-bottom": t("Face on top, screen below"),
    "screen-only": t("Screen recording"),
    "broll-over-voice": t("B-roll"),
    custom: t("Other shot"),
  };
  return names[layout as LayoutId];
}

export function markText(t: T, mark: LineMark): string {
  if (mark === "match") return t("Matches the plan");
  if (mark === "differs") return t("Differs from the plan");
  return t("No clip");
}

export const MARK_GLYPH: Record<LineMark, string> = { match: "✓", differs: "≠", none: "–" };

/** The card's heading: whose item it is and what kind. */
export function itemHeading(t: T, item: CheckItem): string {
  const kind = {
    missing: item.params.left ? t("Taken out of the cut") : t("Missing"),
    layout: t("Layout differs"),
    clip: t("Different clip"),
    text: t("Text not heard"),
    order: t("Order differs"),
    "auto-change": t("I changed this"),
    decision: t("Question from the build"),
  }[item.kind];
  return item.label ? t("{line}: {kind}", { line: lineTitle(t, item.label), kind }) : kind;
}

const quoted = (t: T, text: string) => t("“{text}”", { text });

function after(t: T, label: string | number | undefined): string {
  return label ? t("After {line}.", { line: lineName(t, label) }) : t("First.");
}

function changeText(t: T, item: CheckItem): string {
  const p = item.params;
  const line = lineTitle(t, p.line);
  switch (p.changeKind) {
    case "pauses-cut":
      return Number(p.count) === 1
        ? t("{line}: a pause longer than {max} s cut ({seconds} s).", { line, max: String(p.max), seconds: String(p.seconds) })
        : t("{line}: {count} pauses longer than {max} s cut ({seconds} s in all).", { line, count: String(p.count), max: String(p.max), seconds: String(p.seconds) });
    case "word-boundary":
      if (Number(p.kept) === 1) {
        return p.edge === "start"
          ? t("{line}: starts {seconds} s earlier so “{word}” is whole.", { line, seconds: String(p.seconds), word: String(p.word) })
          : t("{line}: ends {seconds} s later so “{word}” is whole.", { line, seconds: String(p.seconds), word: String(p.word) });
      }
      return p.edge === "start"
        ? t("{line}: the cut-off word “{word}” at the start was left out.", { line, word: String(p.word) })
        : t("{line}: the cut-off word “{word}” at the end was left out.", { line, word: String(p.word) });
    case "face-assumed":
      return t("{line}: I couldn't find a face, so I kept the top of the picture.", { line });
    case "picture-shared":
      return t("{line}: another line already shows the start of {name}, so this line shows its next part (from {seconds} s).", { line, name: String(p.name), seconds: String(p.from) });
    case "picture-length": {
      const what: Record<string, string> = {
        first: t("its first part is used"),
        middle: t("its middle is used"),
        last: t("its last part is used"),
        hold: t("its last frame is held"),
        "play-on": t("the clip keeps playing past its part"),
        "end-early": t("it ends early"),
      };
      return what[String(p.answer)] ? t("{line}: the picture did not fit the line's length, so {what}.", { line, what: what[String(p.answer)] }) : item.cut;
    }
    case "broll-added":
      return t("{line}: {name} shows while you say “{words}”.", { line, name: String(p.name), words: String(p.words) });
    case "better-clip":
      return p.why === "dark" ? t("{line}: I used another clip. In the first one the face was too dark.", { line })
        : p.why === "cut-off" ? t("{line}: I used another clip. In the first one the head was cut off.", { line })
        : p.why === "too-close" ? t("{line}: I used another clip. In the first one the face filled the picture.", { line })
        : t("{line}: I used another clip. In the first one the face couldn't be seen.", { line });
    default:
      return item.cut;
  }
}

/** "Plan: …" and "Cut: …" for a card, in the person's language. */
export function itemPlanCut(t: T, item: CheckItem): { plan: string; cut: string } {
  const p = item.params;
  switch (item.kind) {
    case "missing":
      return { plan: item.lineText ? quoted(t, item.lineText) : item.plan, cut: p.made ? t("The graphic is in, but nobody says the line yet.") : p.at ? t("Still to film, at {at}.", { at: String(p.at) }) : t("Not in the cut.") };
    case "layout":
      return { plan: layoutText(t, p.planLayout), cut: layoutText(t, p.cutLayout) };
    case "clip":
      return {
        plan: t("{clip} at {seconds} s", { clip: String(p.planClip), seconds: String(p.planAt) }),
        cut: t("{clip} at {seconds} s", { clip: String(p.cutClip), seconds: String(p.cutAt) }),
      };
    case "text":
      return { plan: quoted(t, item.lineText ?? ""), cut: p.heard ? quoted(t, String(p.heard)) : t("Nothing is heard.") };
    case "order":
      return { plan: after(t, p.planAfter), cut: after(t, p.cutAfter) };
    case "auto-change":
      return { plan: t("Not asked for."), cut: changeText(t, item) };
    case "decision": {
      const option = item.options?.find((o) => o.id === p.answer);
      return {
        plan: questionText(t, { id: item.decisionId ?? "", lineId: item.lineId ?? "", kind: String(p.decisionKind), question: item.plan, options: item.options ?? [], params: p }),
        cut: option ? t("{answer} (recommended, in use).", { answer: optionText(t, option.label) }) : t("No answer yet."),
      };
    }
    default:
      return { plan: item.plan, cut: item.cut };
  }
}

/** "4 of 6 lines match. 2 need a look, and Cobble made 1 change you didn't ask for." */
export function summaryText(t: T, summary: CheckSummary): string {
  if (summary.open === 0) return t("Matches your plan");
  const head = summary.lines === 1
    ? t("{matching} of 1 line matches.", { matching: String(summary.matching) })
    : t("{matching} of {lines} lines match.", { matching: String(summary.matching), lines: String(summary.lines) });
  const parts: string[] = [];
  if (summary.needLook) parts.push(summary.needLook === 1 ? t("1 needs a look") : t("{count} need a look", { count: String(summary.needLook) }));
  if (summary.changes) parts.push(summary.changes === 1 ? t("Cobble made 1 change you didn't ask for") : t("Cobble made {count} changes you didn't ask for", { count: String(summary.changes) }));
  if (summary.questions) parts.push(summary.questions === 1 ? t("1 question is open") : t("{count} questions are open", { count: String(summary.questions) }));
  if (!parts.length) return head;
  if (parts.length === 1) return t("{head} {rest}.", { head, rest: parts[0] });
  if (parts.length === 2) return t("{head} {first}, and {second}.", { head, first: parts[0], second: parts[1] });
  return t("{head} {first}, {second}, and {third}.", { head, first: parts[0], second: parts[1], third: parts[2] });
}
