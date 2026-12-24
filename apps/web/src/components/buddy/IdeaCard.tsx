/** One idea (prompt 26): the line, where it came from, why it might suit, its tiny question, and what to do with it. */
import { useState } from "react";
import { useLanguage, useT } from "@openreel/i18n/react";
import { laterIdea, type Idea } from "../../services/buddy/ideas";
import { answerAsk, notForMe, planIdea } from "../../services/buddy/idea-actions";
import { sourceText } from "../../services/buddy/sources";
import "./buddy.css";

export function IdeaCard({ idea, here, disabled }: { idea: Idea; /** In the chat: plan it in the open, empty video. */ here?: boolean; disabled?: boolean }) {
  const t = useT();
  const { locale } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [typing, setTyping] = useState(false);
  const [words, setWords] = useState("");
  const off = busy || disabled;
  const plan = async () => {
    setBusy(true);
    setError("");
    try { await planIdea(idea.id, { here }); } catch { setError(t("The new video could not be made. Try again.")); } finally { setBusy(false); }
  };
  const ask = idea.ask;
  return (
    <li className="cb-idea" data-testid="idea-card" data-idea-id={idea.id}>
      <h3>{idea.idea}</h3>
      <ul aria-label={t("Where it came from")} data-testid="idea-sources">
        {idea.sources.map((source) => {
          const text = sourceText(source, t, Date.now(), locale);
          const url = source.kind === "web" ? source.id : source.kind === "reel" || source.kind === "questions" ? source.url : "";
          return <li key={`${source.kind}:${source.id}`} className="cb-idea-from" data-testid="idea-source" data-kind={source.kind}>{url ? <a href={url} target="_blank" rel="noopener noreferrer">{text}</a> : text}</li>;
        })}
      </ul>
      <p data-testid="idea-why">{idea.why}</p>
      {ask && (
        <div className="cb-idea-ask" data-testid="idea-ask">
          <p>{ask.question}</p>
          {ask.answered ? <p data-testid="idea-answered">{ask.answered}</p> : typing ? (
            <form className="cb-idea-row" onSubmit={(event) => { event.preventDefault(); answerAsk(idea.id, words); }}>
              <input className="cb-fr-input" style={{ minHeight: 44, flex: 1, minWidth: 0 }} aria-label={ask.question} value={words} autoFocus onChange={(event) => setWords(event.target.value)} />
              <button type="submit" className="cb-btn" disabled={!words.trim()}>{t("Save")}</button>
            </form>
          ) : (
            <div className="cb-idea-row" role="group" aria-label={ask.question}>
              {ask.answers.map((answer) => <button key={answer} type="button" className="cb-btn" data-testid="idea-answer" disabled={off} onClick={() => answerAsk(idea.id, answer)}>{answer}</button>)}
              <button type="button" className="cb-btn" data-quiet onClick={() => setTyping(true)}>{t("Type it")}</button>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="cb-buddy-error">{error}</p>}
      {idea.state === "planned" ? <p>{t("Planned.")}</p> : idea.state === "dismissed" ? <p>{t("Not for you. Cobble won't offer it again.")}</p> : (
        <div className="cb-idea-row cb-idea-foot">
          <button type="button" className="cb-btn" data-testid="idea-plan" disabled={off} onClick={() => void plan()}>{busy ? t("Starting…") : t("Plan this →")}</button>
          <button type="button" className="cb-btn" data-quiet data-testid="idea-not-for-me" disabled={off} onClick={() => notForMe(idea.id)}>{t("Not for me")}</button>
          {!here && <button type="button" className="cb-btn" data-quiet data-testid="idea-later" disabled={off} onClick={() => laterIdea(idea.id)}>{t("Later")}</button>}
        </div>
      )}
    </li>
  );
}
