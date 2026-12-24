/**
 * Answering a tiny question (prompt 17). A chip, typed words or Skip. When the question is about a gap, the answer
 * fills it in the line right away (one undo step), so a gap never waits on the agent; with an agent connected the
 * answer also goes back to it as the person's reply, and it may tighten the line around the new words.
 */
import { fillGap, lineLabels, openGaps, type PlanLine } from "@openreel/core";
import { usePanel } from "../agent-bridge/agent-panel";
import { noteTheirWords } from "../services/buddy/their-words";
import { useProjectStore } from "../stores/project-store";
import { planAction, planState, runPlanActions } from "./plan-commands";
import { agentReady } from "./script-context";
import { useScriptUi, type TinyQuestion } from "./script-store";

/** Send now, or as soon as the agent has finished what it is doing. */
export function sendWhenFree(words: string, context?: string): void {
  const options = context ? { context } : undefined;
  if (usePanel.getState().send(words, options)) return;
  if (!agentReady()) return;
  const stop = usePanel.subscribe((state) => {
    if (state.running()) return;
    stop();
    usePanel.getState().send(words, options);
  });
}

const labelWords = (lines: readonly PlanLine[], lineId: string) => {
  const label = lineLabels(lines)[lines.findIndex((l) => l.id === lineId)] ?? "";
  return label === "Hook" || label === "End" ? `the ${label.toLowerCase()}` : `line ${label}`;
};

/** Put the answer in the gap. Returns the line's new words, or null when there was no such gap. */
export async function fillLineGap(lineId: string, gapId: string, answer: string): Promise<string | null> {
  const line = planState()?.plan.lines.find((l) => l.id === lineId);
  if (!line || !openGaps(line).some((g) => g.id === gapId || g.label === gapId)) return null;
  const filled = fillGap(line, gapId, answer);
  await runPlanActions("Fill a gap", [planAction("plan/updateLine", { lineId, patch: { text: filled.text, gaps: filled.gaps } })]);
  return filled.text;
}

/** Clicking a gap chip in a line: its question opens (above the input in Chat view, in the margin in Doc view). */
export function openGapQuestion(lineId: string, gapId: string): void {
  const line = planState()?.plan.lines.find((l) => l.id === lineId);
  const gap = line ? openGaps(line).find((g) => g.id === gapId) : undefined;
  if (!gap) return;
  const projectId = useProjectStore.getState().project.id;
  useScriptUi.setState({ question: { id: `gap-${gapId}-${Date.now().toString(36)}`, projectId, question: gap.question, options: [...gap.options], lineId, gapId: gap.id, at: Date.now(), local: true } });
}

/** A chip, typed words, or "" for Skip. */
export async function answerTinyQuestion(question: TinyQuestion, answer: string): Promise<void> {
  const ui = useScriptUi.getState();
  ui.answerQuestion(question.id, answer);
  const words = answer.trim();
  noteTheirWords(words);
  let filled: string | null = null;
  if (words && question.lineId && question.gapId) filled = await fillLineGap(question.lineId, question.gapId, words);
  if (!agentReady()) return;
  const lines = planState()?.plan.lines ?? [];
  if (question.local) {
    // The person opened the gap themselves: tell the agent only when the words went in, so it can tidy the line.
    if (filled && question.lineId) sendWhenFree(words, `The person filled a gap in ${labelWords(lines, question.lineId)} (lineId ${question.lineId}) with their own words: “${words}”. It now reads: “${filled}”. If it reads awkwardly, tighten it with plan_edit_line, keeping their words; otherwise do nothing. Reply in one short sentence.`);
    return;
  }
  if (!words) {
    sendWhenFree("Skip", `The person skipped “${question.question}”. Leave the gap for them to fill and carry on; do not ask it again.`);
    return;
  }
  sendWhenFree(words, filled && question.lineId
    ? `The person answered “${question.question}” with “${words}”. It is in the gap in ${labelWords(lines, question.lineId)} (lineId ${question.lineId}), which now reads: “${filled}”. Tighten that line around their words with plan_edit_line if it needs it, then carry on.`
    : `The person answered “${question.question}”.`);
}
