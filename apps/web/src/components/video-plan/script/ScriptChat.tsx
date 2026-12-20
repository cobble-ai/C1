import { useEffect, useState, useSyncExternalStore } from "react";
import { Loader2, Mic, Square } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { AgentBridgeChip } from "../../../agent-bridge/AgentBridgeChip";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { useDictation } from "../../../video-plan/dictation";
import { SCRIPT_OPENING_QUESTION } from "../../../video-plan/script-context";
import { useScriptUi, type ScriptChoice } from "../../../video-plan/script-store";
import { sendWhenFree } from "../../../video-plan/tiny-questions";
import { AgentPanel } from "../../editor/AgentPanel";
import { TinyQuestionCard } from "./TinyQuestionCard";
import { OfferCard, StageStrip } from "./BriefParts";
import { useVideoPlan } from "../../../video-plan/plan-commands";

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

/** The composer's mic: tap to talk, tap again to stop; the words land in the input box. */
export function MicButton({ onText, big = false }: { onText: (text: string) => void; big?: boolean }) {
  const t = useT();
  const mic = useDictation(onText);
  if (!mic.supported) return null;
  const label = mic.state === "recording" ? t("Stop and use what I said") : mic.state === "transcribing" ? t("Working out the words…") : t("Talk instead of typing");
  return (
    <>
      <button type="button" className={big ? "cb-s2-bigmic" : "cb-icon"} data-testid={big ? "script-start-mic" : "script-mic"} data-state={mic.state}
        aria-label={label} title={label} aria-pressed={mic.state === "recording"} disabled={mic.state === "transcribing"} onClick={mic.toggle}>
        {mic.state === "recording" ? <Square aria-hidden /> : mic.state === "transcribing" ? <Loader2 aria-hidden className="cb-spin" /> : <Mic aria-hidden />}
      </button>
      {big && mic.state === "recording" && <span className="sr-only" role="status">{t("Listening")}</span>}
      {mic.error && <span className="cb-s2-micerr" role="status" data-testid="script-mic-error">{t(mic.error)}</span>}
    </>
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
  const [draft, setDraft] = useState<{ text: string; n: number } | undefined>(undefined);
  const mine = choices.filter((c) => c.projectId === projectId);
  const myOffers = offers.filter((o) => o.projectId === projectId);
  // Choices and cards in the order they were offered.
  const thread = [...mine.map((c) => ({ at: c.at, node: <Choice key={c.id} choice={c} /> })), ...myOffers.map((o) => ({ at: o.at, node: <OfferCard key={o.id} offer={o} /> }))].sort((a, b) => a.at - b.at);
  const open = question && question.projectId === projectId && question.answered === undefined ? question : null;
  const paired = bridge.status === "paired";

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
          <p>{t("Connect Claude Code to get help writing")}</p>
          <AgentBridgeChip />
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
        placeholder={t("Reply to Claude")}
        emptyState={<p className="cb-script-empty-q" data-testid="script-opening-question">{t(SCRIPT_OPENING_QUESTION)}</p>}
        after={thread.length ? <ul className="cb-script-choices" style={{ listStyle: "none", padding: 0 }}>{thread.map((item) => item.node)}</ul> : null}
        aboveComposer={open ? <TinyQuestionCard question={open} where="chat" /> : null}
        composerExtra={<MicButton onText={(text) => setDraft((was) => ({ text, n: (was?.n ?? 0) + 1 }))} />}
        draft={draft}
      />
    </section>
  );
}
