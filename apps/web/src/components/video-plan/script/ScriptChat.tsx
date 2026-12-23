import { StylePill } from "./StylePill";
import { useEffect, useSyncExternalStore } from "react";
import { useT } from "@openreel/i18n/react";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { SCRIPT_OPENING_QUESTION } from "../../../video-plan/script-context";
import { useScriptUi, type ScriptChoice } from "../../../video-plan/script-store";
import { sendWhenFree } from "../../../video-plan/tiny-questions";
import { AgentPanel } from "../../editor/AgentPanel";
import { TinyQuestionCard } from "./TinyQuestionCard";
export { MicButton } from "./MicButton";
import { PlanBox, SentAttachments } from "./PlanBox";
import { OfferCard, StageStrip } from "./BriefParts";
import { useVideoPlan } from "../../../video-plan/plan-commands";
import { useCanvasAsk } from "../../../video-plan/canvas/canvas-changes";

/** A craft choice (three hooks, say): a card in the thread with one button per option. */
function Choice({ choice }: { choice: ScriptChoice }) {
  const t = useT();
  const running = usePanel((s) => Boolean(s.running()));
  const answered = choice.answered !== undefined;
  return (
    <li className="cb-script-choice" data-testid="script-choice" data-answered={answered || undefined}>
      <p>{choice.question}</p>
      <div className="opts" role="group" aria-label={choice.question}>
        {choice.options.map((option) => (
          <button
            key={option}
            type="button"
            data-testid="script-choice-option"
            data-picked={choice.answered === option || undefined}
            disabled={answered || running}
            onClick={() => { useScriptUi.getState().answerChoice(choice.id, option); sendWhenFree(option); }}
          >
            {option}
          </button>
        ))}
      </div>
      {!answered && <p className="or">{t("Or type your own below.")}</p>}
    </li>
  );
}

/**
 * The chat in the middle of the Script screen (Chat view): the editor's own agent panel, the same chat for this
 * project, in Claude's style. Craft choices sit in the thread; a tiny question is pinned above the input box.
 */
export function ScriptChat() {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const projectId = useProjectStore((s) => s.project.id);
  const choices = useScriptUi((s) => s.choices);
  const offers = useScriptUi((s) => s.offers);
  const brief = useVideoPlan()?.plan.brief;
  const question = useScriptUi((s) => s.question);
  const mine = choices.filter((c) => c.projectId === projectId);
  const myOffers = offers.filter((o) => o.projectId === projectId);
  // Choices and cards in the order they were offered.
  const thread = [...mine.map((c) => ({ at: c.at, node: <Choice key={c.id} choice={c} /> })), ...myOffers.map((o) => ({ at: o.at, node: <OfferCard key={o.id} offer={o} /> }))].sort((a, b) => a.at - b.at);
  const open = question && question.projectId === projectId && question.answered === undefined ? question : null;
  const paired = bridge.status === "paired";
  const canvasAsk = useCanvasAsk((s) => s.fill);

  // Answering by typing closes the open choice.
  useEffect(() => usePanel.subscribe((state, previous) => {
    if (state.cards.length > previous.cards.length) {
      const prompt = state.cards.at(-1)?.prompt ?? "";
      const ui = useScriptUi.getState();
      for (const c of ui.choices) if (c.answered === undefined && c.projectId === projectId) ui.answerChoice(c.id, prompt);
      // Typing an answer ("2 but funny") closes the open cards too.
      for (const o of ui.offers) if (o.picked === undefined && o.projectId === projectId) ui.pickOffer(o.id, "typed");
    }
  }), [projectId]);

  if (!paired) {
    return (
      <section className="cb-s2-chat" aria-label={t("Chat")} data-testid="script-chat">
        <div className="cb-script-connect" data-testid="script-connect">
          <p>{t("Connect Claude Code (top right) to get help writing")}</p>
          <p className="cb-s2-muted">{t("You can write the script by hand without it.")}</p>
        </div>
      </section>
    );
  }
  return (
    <section className="cb-s2-chat" aria-label={t("Chat")} data-testid="script-chat">
      {brief && <StageStrip brief={brief} />}
      <AgentPanel
        hideHeader
        emptyState={<p className="cb-script-empty-q" data-testid="script-opening-question">{t(SCRIPT_OPENING_QUESTION)}</p>}
        after={thread.length ? <ul className="cb-script-choices" style={{ listStyle: "none", padding: 0 }}>{thread.map((item) => item.node)}</ul> : null}
        aboveComposer={open ? <TinyQuestionCard question={open} where="chat" /> : null}
        attachmentView={(attachments) => <SentAttachments attachments={attachments} />}
        composer={<PlanBox variant="chat" placeholder={t("Reply to Claude, or drop a screenshot or a video for Claude to see")} label={t("Reply to Claude")} pill={<StylePill />} fill={canvasAsk ?? undefined}
          onSend={({ text, attachments, context }) => usePanel.getState().send(text, { context, attachments })} />}
      />
    </section>
  );
}
