/**
 * One tiny question (prompt 17): a small orange dot, a few words, 2 or 3 answer chips, Type it and Skip. Pinned
 * above the chat's input box in Chat view; a margin comment beside its line in Doc view. One at a time.
 */
import { useEffect, useRef, useState } from "react";
import { useT } from "@openreel/i18n/react";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { answerTinyQuestion } from "../../../video-plan/tiny-questions";
import type { TinyQuestion } from "../../../video-plan/script-store";
import "./tiny-question.css";

export function TinyQuestionCard({ question, where }: { question: TinyQuestion; where: "chat" | "margin" }) {
  const t = useT();
  const running = usePanel((s) => Boolean(s.running()));
  // With no answers to tap, there is only typing.
  const [typing, setTyping] = useState(question.options.length === 0);
  const [words, setWords] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (typing) input.current?.focus(); }, [typing]);
  // An agent's question waits until its turn ends: the answer is its next message.
  const busy = running && !question.local;
  const answer = (value: string) => void answerTinyQuestion(question, value);
  return (
    <div className="cb-tiny" data-testid="tiny-question" data-where={where} data-line-id={question.lineId} role="group" aria-label={question.question}>
      <p className="cb-tiny-q"><span className="cb-tiny-dot" aria-hidden />{question.question}</p>
      {typing ? (
        <form className="cb-tiny-type" onSubmit={(event) => { event.preventDefault(); if (words.trim()) answer(words); }}>
          <input ref={input} data-testid="tiny-question-input" value={words} placeholder={t("Your answer")} aria-label={t("Your answer")}
            onChange={(event) => setWords(event.target.value)}
            onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape" && question.options.length) setTyping(false); }} />
          <button type="submit" className="cb-chip-s2" data-testid="tiny-question-send" disabled={!words.trim() || busy}>{t("Send")}</button>
          {question.options.length === 0 && <button type="button" className="cb-chip-s2" data-quiet data-testid="tiny-question-skip" disabled={busy} onClick={() => answer("")}>{t("Skip")}</button>}
        </form>
      ) : (
        <div className="cb-tiny-opts">
          {question.options.map((option) => (
            <button key={option} type="button" className="cb-chip-s2" data-testid="tiny-question-option" disabled={busy} onClick={() => answer(option)}>{option}</button>
          ))}
          <button type="button" className="cb-chip-s2" data-quiet data-testid="tiny-question-type" onClick={() => setTyping(true)}>{t("Type it")}</button>
          <button type="button" className="cb-chip-s2" data-quiet data-testid="tiny-question-skip" disabled={busy} onClick={() => answer("")}>{t("Skip")}</button>
        </div>
      )}
    </div>
  );
}
