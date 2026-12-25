import { StylePill } from "./StylePill";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useT } from "@openreel/i18n/react";
import { bridgeBehind, pairingAgain, usePanel, type RunCard } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { SCRIPT_OPENING_QUESTION } from "../../../video-plan/script-context";
import { openQuestion, useScriptUi, type BriefOffer, type ScriptChoice, type TinyQuestion } from "../../../video-plan/script-store";
import { answerTinyQuestion, sendWhenFree } from "../../../video-plan/tiny-questions";
import { Cobble } from "../../brand/Cobble";
import { ChatIdeas } from "../../buddy/ChatIdeas";
import { AgentPanel } from "../../editor/AgentPanel";
import { useNotReady, WhyLine } from "../../connection/ConnectionHelp";
import { TinyQuestionCard } from "./TinyQuestionCard";
export { MicButton } from "./MicButton";
import { PlanBox, SentAttachments } from "./PlanBox";
import { OfferCard, StageStrip } from "./BriefParts";
import { useVideoPlan } from "../../../video-plan/plan-commands";
import { useCanvasAsk } from "../../../video-plan/canvas/canvas-changes";

/** A craft choice (three hooks, say): a card in the reply that asked, with one button per option. */
function Choice({ choice, onPick }: { choice: ScriptChoice; onPick?: (option: string) => void }) {
  const running = usePanel((s) => Boolean(s.running()));
  const answered = choice.answered !== undefined && !onPick;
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
            onClick={() => {
              if (onPick) { onPick(option); return; }
              useScriptUi.getState().answerChoice(choice.id, option);
              sendWhenFree(option);
            }}
          >
            {option}
          </button>
        ))}
      </div>
      
    </li>
  );
}

type Item =
  | { kind: "choice"; at: number; choice: ScriptChoice }
  | { kind: "offer"; at: number; offer: BriefOffer }
  | { kind: "question"; at: number; question: TinyQuestion };

const OFFER_QUESTION: Record<BriefOffer["kind"], string> = { angles: "Which way in?", formats: "Which format, and which hook?" };

const answeredOf = (item: Item): boolean => item.kind === "choice" ? item.choice.answered !== undefined
  : item.kind === "offer" ? item.offer.picked !== undefined : item.question.answered !== undefined;
const answerRunOf = (item: Item): string | undefined => item.kind === "choice" ? item.choice.answerRun : item.kind === "offer" ? item.offer.answerRun : item.question.answerRun;
const itemId = (item: Item) => (item.kind === "choice" ? item.choice.id : item.kind === "offer" ? item.offer.id : item.question.id);

/** The question and its answer, for an answered block: grey question, the answer under it. */
function questionAndAnswer(item: Item, cards: readonly RunCard[], t: ReturnType<typeof useT>): { question: string; answer: string } {
  const typed = () => cards.find((card) => card.id === answerRunOf(item))?.prompt ?? t("Something else");
  if (item.kind === "choice") return { question: item.choice.question, answer: item.choice.answered ?? "" };
  if (item.kind === "question") return { question: item.question.question, answer: item.question.answered ? item.question.answered : t("Skipped") };
  const { offer } = item;
  const picked = offer.picked;
  const answer = typeof picked === "number"
    ? offer.kind === "angles" ? offer.cards[picked]?.title ?? "" : offer.cards[picked]?.format ?? ""
    : picked === "mix" ? t("Mix them") : typed();
  return { question: t(OFFER_QUESTION[offer.kind]), answer };
}

/**
 * Change an answer: like Edit on the message that carried it. The chat goes back to just before that message, then
 * the new answer is sent in its place (prompt 24).
 */
async function reanswer(item: Item, act: () => void | Promise<void>): Promise<void> {
  const panel = usePanel.getState();
  const run = answerRunOf(item);
  if (panel.running()) return;
  if (run && panel.cards.some((card) => card.id === run) && !panel.prepareReplace(run)) return;
  await act();
  if (usePanel.getState().replacing) usePanel.getState().cancelReplace();
}

/** Answered choices, cards and questions of one reply: one quiet block. Clicking it opens them to change the answer. */
function AnsweredBlock({ items }: { items: Item[] }) {
  const t = useT();
  const cards = usePanel((s) => s.cards);
  const running = usePanel((s) => Boolean(s.running()));
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <li className="cb-answered-open" data-testid="answered-open">
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {items.map((item) => {
            if (item.kind === "choice") {
              return <Choice key={item.choice.id} choice={item.choice}
                onPick={(option) => { setOpen(false); void reanswer(item, () => { useScriptUi.getState().answerChoice(item.choice.id, option); sendWhenFree(option); }); }} />;
            }
            if (item.kind === "offer") return <OfferCard key={item.offer.id} offer={item.offer} reopened onPick={(act) => { setOpen(false); void reanswer(item, act); }} />;
            const q = item.question;
            return <Choice key={q.id} choice={{ id: q.id, projectId: q.projectId, question: q.question, options: q.options, at: q.at, answered: q.answered }}
              onPick={(option) => {
                setOpen(false);
                void reanswer(item, async () => {
                  useScriptUi.setState((state) => ({ pastQuestions: state.pastQuestions.map((p) => (p.id === q.id ? { ...p, answered: option, answerRun: undefined } : p)) }));
                  await answerTinyQuestion({ ...q, answered: undefined }, option);
                });
              }} />;
          })}
        </ul>
        <button type="button" className="cb-chip" data-quiet data-testid="answered-keep" onClick={() => setOpen(false)}>{t("Keep my answer")}</button>
      </li>
    );
  }
  return (
    <li className="cb-answered" data-testid="answered-block">
      <button type="button" disabled={running} onClick={() => setOpen(true)} aria-label={t("Change this answer")} title={t("Change this answer")}>
        {items.map((item) => {
          const { question, answer } = questionAndAnswer(item, cards, t);
          return (
            <span key={itemId(item)} className="cb-answered-pair">
              <span className="cb-answered-q">{question}</span>
              <span className="cb-answered-a" data-testid="answered-answer">{answer}</span>
            </span>
          );
        })}
      </button>
    </li>
  );
}

/** What one reply put in the chat: open ones as they are; answered ones run together into quiet blocks. */
function ItemList({ items }: { items: Item[] }) {
  const groups: Array<{ answered: boolean; items: Item[] }> = [];
  for (const item of items) {
    const answered = answeredOf(item);
    const last = groups.at(-1);
    if (answered && last?.answered) last.items.push(item);
    else groups.push({ answered, items: [item] });
  }
  if (!groups.length) return null;
  return (
    <ul className="cb-script-choices" data-testid="turn-extras" style={{ listStyle: "none", padding: 0 }}>
      {groups.map((group) => group.answered
        ? <AnsweredBlock key={itemId(group.items[0])} items={group.items} />
        : group.items.map((item) => item.kind === "choice" ? <Choice key={item.choice.id} choice={item.choice} />
          : item.kind === "offer" ? <OfferCard key={item.offer.id} offer={item.offer} /> : null))}
    </ul>
  );
}

/**
 * The chat in the middle of the Script screen (Chat view): the editor's own agent panel, the same chat for this
 * project. Choices and cards sit inside the reply that offered them; a tiny question is pinned above the input box.
 */
export function ScriptChat() {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const projectId = useProjectStore((s) => s.project.id);
  const choices = useScriptUi((s) => s.choices);
  const offers = useScriptUi((s) => s.offers);
  const past = useScriptUi((s) => s.pastQuestions);
  const cards = usePanel((s) => s.cards);
  const plan = useVideoPlan()?.plan;
  const brief = plan?.brief;
  const question = useScriptUi((s) => s.question);
  // Everything the agent put in the chat, newest set only: a set replaced before it was answered is gone.
  const items: Item[] = [
    ...choices.filter((c) => c.projectId === projectId && !c.replaced).map((choice): Item => ({ kind: "choice", at: choice.at, choice })),
    ...offers.filter((o) => o.projectId === projectId && o.picked !== "replaced").map((offer): Item => ({ kind: "offer", at: offer.at, offer })),
    ...past.filter((q) => q.projectId === projectId && !q.local && q.runId).map((q): Item => ({ kind: "question", at: q.at, question: q })),
  ].sort((a, b) => a.at - b.at);
  const runs = new Set(cards.map((card) => card.id));
  const runOfItem = (item: Item) => (item.kind === "choice" ? item.choice.runId : item.kind === "offer" ? item.offer.runId : item.question.runId);
  // Ones from no run in this chat (a stage reopened by hand): after the chat, open ones only.
  const loose = items.filter((item) => !runOfItem(item) && !answeredOf(item));
  const open = openQuestion(question, projectId, plan?.lines);
  const paired = bridge.status === "paired";
  const canvasAsk = useCanvasAsk((s) => s.fill);
  const why = useNotReady();
  const [tried, setTried] = useState(false);

  // A new message: it carries the answers given since the last one. Answering by typing closes what was open.
  useEffect(() => usePanel.subscribe((state, previous) => {
    const last = state.cards.at(-1);
    if (!last || last.id === previous.cards.at(-1)?.id || last.state !== "starting") return;
    const ui = useScriptUi.getState();
    for (const c of ui.choices) if (c.answered === undefined && !c.replaced && c.projectId === projectId) ui.answerChoice(c.id, last.prompt);
    // Typing an answer ("2 but funny") closes the open cards too.
    for (const o of ui.offers) if (o.picked === undefined && o.projectId === projectId) ui.pickOffer(o.id, "typed");
    ui.noteAnswers(projectId, last.id);
  }), [projectId]);

  // A dropped connection keeps the conversation on screen: only an empty chat gives way to this.
  if (!paired && !cards.length) {
    return (
      <section className="cb-s2-chat" aria-label={t("Chat")} data-testid="script-chat">
        <div className="cb-script-connect" data-testid="script-connect">
          <Cobble size={120} place="plan" />
          <p>{t("Connect Claude and I'll help you write.")}</p>
        </div>
      </section>
    );
  }
  return (
    <section className="cb-s2-chat" aria-label={t("Chat")} data-testid="script-chat">
      {brief && <StageStrip brief={brief} />}
      <AgentPanel
        hideHeader
        place="plan"
        emptyState={<p className="cb-script-empty-q" data-testid="script-opening-question">{t(SCRIPT_OPENING_QUESTION)}</p>}
        turnExtras={(card) => <><ChatIdeas runId={card.id} /><ItemList items={items.filter((item) => runOfItem(item) === card.id)} /></>}
        after={loose.length && runs ? <ItemList items={loose} /> : null}
        aboveComposer={open ? <TinyQuestionCard question={open} where="chat" /> : null}
        attachmentView={(attachments) => <SentAttachments attachments={attachments} />}
        composer={<>
          {tried && why && <WhyLine words={why} />}
          <PlanBox variant="chat" placeholder={t("Reply")} label={t("Reply to Cobble")} pill={<StylePill />} fill={canvasAsk ?? undefined}
            onSend={({ text, attachments, context }) => {
              // With Claude not there, say why instead of doing nothing. What they typed stays in the box.
              const sent = !(why && !pairingAgain() && !bridgeBehind()) && usePanel.getState().send(text, { context, attachments });
              setTried(!sent);
              return sent;
            }} />
        </>}
      />
    </section>
  );
}
