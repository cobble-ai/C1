/**
 * Making the cut (#/project/<id>/cut): the build's real stages with ticks and an estimate, then the build's questions,
 * one at a time, and "Open the cut". The build runs outside this screen (video-plan/plan-build-apply.ts), so leaving
 * it does not stop the build; the project card on Home shows its progress.
 */
import React, { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Volume2 } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { lineLabels, type ClipSpan, type PlanDecision } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { useRouter } from "../../../hooks/use-router";
import { installAgentPanel, usePanel } from "../../../agent-bridge/agent-panel";
import { startAgentBridge } from "../../../agent-bridge/client";
import { useVideoPlan } from "../../../video-plan/plan-commands";
import { answerDecision, estimateSeconds, isBuilding, runCutBuild, useCutBuild, type BuildProgress } from "../../../video-plan/plan-build-apply";
import { errorText, lineName, optionText, questionText, stageRows } from "./cut-words";
import { doDueAsks } from "../../../video-plan/due-asks";
import { ClipThumb, playSpan, seconds } from "../plan/ClipThumb";
import "./cut.css";
import { Cobble } from "../../brand/Cobble";
import { SmallAskCard } from "../SmallAskCard";

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * A picture of a part of a clip and where it is in the clip (two parts of one clip have the same name). Pressing it
 * plays that part's sound, so two goes at one line can be told apart; hovering plays it too.
 */
const Thumb: React.FC<{ span: ClipSpan }> = ({ span }) => {
  const t = useT();
  const media = useProjectStore((s) => s.project.mediaLibrary.items.find((item) => item.id === span.mediaId));
  if (!media) return null;
  return (
    <button type="button" className="cb-cut-thumb" data-testid="cut-thumb" aria-label={t("Hear {name} at {time}", { name: media.name, time: seconds(span.sourceIn) })} onClick={() => playSpan(media, span)}>
      <ClipThumb media={media} kind={null} span={span} large />
      <span className="name">{media.name}</span>
      <span className="at font-mono"><Volume2 size={14} aria-hidden /> {seconds(span.sourceIn)}</span>
    </button>
  );
};

const Question: React.FC<{ decision: PlanDecision; index: number; count: number; onDone: (sent?: boolean) => void }> = ({ decision, index, count, onDone }) => {
  const t = useT();
  const agentReady = usePanel((s) => s.cli?.state === "ready");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [other, setOther] = useState("");
  const options = [...decision.options].sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended));
  const question = questionText(t, decision);
  const answer = async (optionId: string) => {
    setBusy(true);
    setError("");
    const outcome = await answerDecision(decision.id, optionId);
    setBusy(false);
    if (!outcome.ok) setError(errorText(t, outcome.error));
    else onDone();
  };
  const send = () => {
    const text = other.trim();
    if (!text) return;
    const line = lineName(t, decision.params?.line);
    const sent = usePanel.getState().send(
      `About ${line} of the plan (line id ${decision.lineId}): ${text}\nThe cut builder asked: "${decision.question}" (question ${decision.id}). Change only that line, with build_cut_for_line or apply_layout, and never reorder the lines.`,
    );
    if (!sent) setError(t("I'm busy. Try again when I've finished."));
    else onDone(true);
  };
  return (
    <section
      className="cb-cut-question"
      aria-labelledby="cut-question"
      data-testid="cut-question"
      onKeyDown={(event) => {
        // Esc skips the question and keeps the recommended answer, unless the person is typing in the box.
        if (event.key === "Escape" && !busy && !(event.target instanceof HTMLInputElement)) {
          event.stopPropagation();
          onDone();
        }
      }}
    >
      <p className={count > 1 ? "cb-cut-count" : "sr-only"}>{t("Question {k} of {n}", { k: String(index + 1), n: String(count) })}</p>
      <h2 id="cut-question">{question}</h2>
      {!!decision.about?.length && <div className="cb-cut-thumbs">{decision.about.map((span, i) => <Thumb key={i} span={span} />)}</div>}
      <div className="cb-cut-options">
        {options.map((option) => (
          <button key={option.id} type="button" className="cb-btn" data-primary={option.recommended ? "" : undefined} data-testid={`cut-option-${option.id}`} disabled={busy} autoFocus={option.id === options[0]?.id} onClick={() => void answer(option.id)}>
            {optionText(t, option.label)}
            {option.recommended && <span className="sr-only">{t("Recommended")}</span>}
          </button>
        ))}
      </div>
      {agentReady && (
        <form className="cb-cut-other" onSubmit={(event) => { event.preventDefault(); send(); }}>
          <label htmlFor="cut-other" className="sr-only">{t("Something else")}</label>
          <div>
            <input id="cut-other" className="cb-input" value={other} onChange={(event) => setOther(event.target.value)} placeholder={t("Tell me what to do")} disabled={busy} />
            <button type="submit" className="cb-btn" disabled={busy || !other.trim()}>{t("Send")}</button>
          </div>
        </form>
      )}
      <button type="button" className="cb-btn cb-cut-skip" data-quiet="" disabled={busy} onClick={() => onDone()}>{t("Skip")}</button>
      {busy && <p className="cb-cut-note" role="status">{t("Re-cutting this line…")}</p>}
      {error && <p className="cb-cut-error" role="alert">{error}</p>}
    </section>
  );
};

const Stages: React.FC<{ progress: BuildProgress }> = ({ progress }) => {
  const t = useT();
  const running = progress.stage !== "done" && progress.stage !== "failed";
  const now = useNow(running);
  const left = estimateSeconds(progress, now);
  const rows = stageRows(t, progress);
  // The bar shows the same stages as the list: each finished stage fills its share, the one in progress half of it.
  const filled = progress.stage === "done" ? 1 : rows.reduce((sum, row) => sum + (row.state === "done" ? 1 : row.state === "now" ? 0.5 : 0), 0) / Math.max(1, rows.length);
  const percent = Math.round(filled * 100);
  return (
    <>
      {progress.stage === "failed" ? <span className="cb-cut-sorry"><Cobble size={96} place="cut" here={{ stuck: true, working: false }} /></span> : (
        <div className="cb-cut-bar cb-progress-mascot" data-testid="cut-bar">
          {/* The mascot sits on the bar at the fill point, and settles there as it moves. */}
          <span className="cb-cut-bar-pin" style={{ left: `${percent}%` }}>
            <Cobble size={64} place="cut" here={progress.stage === "done" ? { done: true, working: false } : undefined} />
          </span>
          <div className="cb-cut-bar-track" aria-hidden="true">
            <span className="cb-cut-bar-fill" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}
      <ol className={running ? "cb-cut-stages" : "sr-only"} data-testid="cut-stages">
        {rows.map((row) => (
          <li key={row.key} data-state={row.state} data-testid={`cut-stage-${row.key}`}>
            <span className="cb-cut-tick" aria-hidden="true">
              {row.state === "done" ? <Check /> : row.state === "now" ? <Loader2 className="cb-cut-spin" /> : null}
            </span>
            <span>{row.text}</span>
            {row.state === "done" && <span className="sr-only">{t("done")}</span>}
          </li>
        ))}
      </ol>
      {running && left !== null && <p className="cb-cut-note" role="status">{t("About {seconds} s left", { seconds: String(left) })}</p>}
    </>
  );
};

export const MakingTheCut: React.FC = () => {
  const t = useT();
  const { navigate } = useRouter();
  const projectId = useProjectStore((s) => s.project.id);
  const state = useVideoPlan();
  const progress = useCutBuild((s) => s.builds[projectId]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [sent, setSent] = useState(false);
  const [confirmAgain, setConfirmAgain] = useState(false);

  // Claude helps choose what is seen, so the connection holds here too.
  useEffect(() => { installAgentPanel(); return startAgentBridge(); }, []);

  // A plan that was never built is built as the screen opens; a built one asks first, so hand edits are not lost.
  useEffect(() => {
    if (!state || progress || isBuilding()) return;
    if (state.built) {
      setConfirmAgain(true);
      return;
    }
    void runCutBuild({ track: true }).then(doDueAsks);
    // Once per opening of the screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const questions = useMemo(() => (state?.decisions ?? []).filter((decision) => decision.answeredBy === "default"), [state?.decisions]);
  const open = questions.filter((decision) => !skipped.includes(decision.id));
  const done = progress?.stage === "done";
  const failed = progress?.stage === "failed";
  const current = (done || !progress) && !confirmAgain ? open[0] : undefined;
  // How many questions the build asked, counted once it is done, for "Question k of n".
  const [total, setTotal] = useState(0);
  useEffect(() => {
    if (done && !total) setTotal(questions.length);
    if (!done && total) setTotal(0);
  }, [done, total, questions.length]);

  if (!state) {
    return (
      <main className="cb-cut" data-testid="cut-screen">
        <h1>{t("Making the cut")}</h1>
        <p>{t("This video has no plan yet. Make one first.")}</p>
        <button type="button" className="cb-btn" onClick={() => navigate("plan", { projectId })}>{t("Go to the plan")}</button>
      </main>
    );
  }

  const start = () => {
    setConfirmAgain(false);
    setSkipped([]);
    setSent(false);
    void runCutBuild({ track: true }).then(doDueAsks);
  };

  const missed = progress?.summary?.missing.length === 1 ? state.plan.lines[lineLabels(state.plan.lines).indexOf(progress.summary.missing[0])] : undefined;
  return (
    <main className="cb-cut" data-testid="cut-screen">
      <h1 className={confirmAgain && !progress ? "sr-only" : undefined}>{failed ? t("That cut didn't work") : done ? t("The cut is ready") : t("Making the cut")}</h1>
      {confirmAgain && !progress ? (
        <section className="cb-cut-again" data-testid="cut-again">
          <span className="cb-cut-sorry"><Cobble size={84} place="cut" here={{ awake: true, asking: true, working: false }} /></span>
          <h2>{t("Cut it again?")}</h2>
          <p className="cb-cut-note">{t("It replaces your cut. Undo brings it back.")}</p>
          <div className="cb-cut-options">
            <button type="button" className="cb-btn cb-main" data-primary="" onClick={() => navigate("editor")}>{t("Open the cut")}</button>
            <button type="button" className="cb-btn" onClick={start}>{t("Cut again")}</button>
          </div>
        </section>
      ) : progress ? (
        <Stages progress={progress} />
      ) : (
        <p className="cb-cut-note" role="status">{t("Starting…")}</p>
      )}

      {failed && (
        <section className="cb-cut-failed" role="alert">
          <p>{progress?.error ? errorText(t, progress.error) : t("Try again, or go back to the plan.")}</p>
          <div className="cb-cut-options">
            <button type="button" className="cb-btn cb-main" data-primary="" onClick={start}>{t("Try again")}</button>
            <button type="button" className="cb-btn" data-quiet="" onClick={() => navigate("plan", { projectId })}>{t("Back to the plan")}</button>
          </div>
        </section>
      )}

      {current && (
        <Question
          key={current.id}
          decision={current}
          index={Math.max(0, Math.max(total, open.length) - open.length)}
          count={Math.max(total, open.length)}
          onDone={(toAgent) => {
            if (toAgent) setSent(true);
            setSkipped((list) => [...list, current.id]);
          }}
        />
      )}
      {sent && <p className="cb-cut-note" role="status">{t("On it.")}</p>}

      {done && !current && (
        <section className="cb-cut-done" data-testid="cut-done">
          {progress?.summary && (
            <p className="cb-cut-note">
              {t("{placed} of {total} lines are in.", { placed: String(progress.summary.placed), total: String(state.plan.lines.length) })}
              {progress.summary.missing.length === 1 ? ` ${t("No clip for {line}: “{words}”", { line: lineName(t, progress.summary.missing[0]), words: missed?.text || missed?.shotNote || "" })}`
                : progress.summary.missing.length > 0 && ` ${t("No clip for {lines}.", { lines: progress.summary.missing.map((label) => lineName(t, label)).join(", ") })}`}
              {open.length > 0 && ` ${t("{count} questions left for later.", { count: String(open.length) })}`}
            </p>
          )}
          <SmallAskCard />
          <button type="button" className="cb-btn cb-cut-primary cb-main" data-primary="" data-testid="cut-open" onClick={() => navigate("editor")} autoFocus>
            {t("Open the cut")}
          </button>
        </section>
      )}
    </main>
  );
};
