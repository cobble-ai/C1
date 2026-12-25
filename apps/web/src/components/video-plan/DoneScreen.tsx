/**
 * The end (#/project/<id>/done), after an export finishes: the video playing with the sound off, "Your video is
 * ready", where the file went (Download again on the web, Reveal in folder in the app), the plan items still open, an
 * "I posted it" tick (Home's streak shows posted days), one optional question for "my numbers" ("Was this one faster
 * than the last?" from the second video on), and the main button, "Plan your next video", which starts a new plan-first video
 * with the same style on its script screen.
 */
import React, { useEffect, useState } from "react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { lastExport, previousExport, saveNumber, saveVsLast, SPEEDS, VS_LAST, type Speed, type VsLast } from "../../services/journey";
import { dayKey, isPosted, togglePosted, usePostedMarks } from "../../services/posted";
import { lastExportFile } from "../../services/last-export-file";
import { startPlanCheck, usePlanCheck } from "../../video-plan/plan-check-store";
import { startPlanVideo } from "../../video-plan/journey-actions";
import { useJourneys } from "../../video-plan/stage-facts";
import { goToStep } from "./PathBar";
import { TourMark } from "./TourMark";
import { Cobble } from "../brand/Cobble";
import "../first-run/journey.css";
import "./second-video.css";

const SPEED_LABEL: Record<Speed, string> = {
  "much-faster": "Much faster",
  "a-bit-faster": "A bit faster",
  "about-the-same": "About the same",
  slower: "Slower",
};

const VS_LAST_LABEL: Record<VsLast, string> = {
  faster: "Faster",
  "about-the-same": "About the same",
  slower: "Slower",
};

function baseName(file: string): string {
  return file.split(/[\\/]/).pop() ?? file;
}

export const DoneScreen: React.FC = () => {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const projectName = useProjectStore((s) => s.project.name);
  const hasPlan = useProjectStore((s) => (s.project.videoPlan?.plan.lines.length ?? 0) > 0);
  useJourneys();
  const record = lastExport(projectId);
  const file = lastExportFile(record?.at ?? 0);
  const open = usePlanCheck((s) => (s.projectId === projectId ? s.summary?.open ?? 0 : 0));
  const [answer, setAnswer] = useState<Speed | VsLast | null>(null);
  // From the second video on, the question compares with the last video instead (prompt 21).
  const earlier = previousExport(projectId);
  const marks = usePostedMarks();
  const postedDay = record ? dayKey(record.at) : "";
  const posted = record ? isPosted(projectId, postedDay, marks) : false;
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => (hasPlan ? startPlanCheck() : undefined), [hasPlan]);

  const revealable = record?.delivery === "file" && typeof window.openreel?.fs?.revealInFolder === "function";
  const download = () => {
    if (!file) return;
    const anchor = document.createElement("a");
    anchor.href = file.url;
    anchor.download = file.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };
  const next = async () => {
    setStarting(true);
    setError("");
    try { await startPlanVideo(); } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
      setStarting(false);
    }
  };

  return (
    <div className="cb-done" data-testid="done-screen">
      <TourMark mark="done" projectId={projectId} />
      <header className="cb-done-bar">
        <a href="#/home">{t("Home")}</a>
        <h1>{projectName}</h1>
      </header>
      <div className="cb-done-body">
        <div className="cb-done-inner">
          <div className="cb-done-preview">
            {/* The dither glows up from below the finished cut, away from the words on the right. */}
            <span className="dither cb-done-dither" aria-hidden="true" />
            {file ? (
              <video className="cb-done-video" data-testid="done-video" src={file.url} autoPlay muted loop playsInline controls />
            ) : (
              <div className="cb-done-none" data-testid="done-no-video">{record ? t("The video is saved. Open it from where it went to watch it.") : t("This video has not been exported yet.")}</div>
            )}
          </div>
          <div className="cb-done-side">
            <Cobble size={120} place="done" moment here={{ done: true, working: false, thinking: false, dragging: false }} />
            <h2 className="cb-display">{t("Your video is ready")}</h2>
            {record && (
              <>
                <p data-testid="done-where">{record.delivery === "file" ? t("Saved to {file}", { file: record.file }) : t("Saved to your Downloads folder as {file}", { file: baseName(record.file) })}</p>
                <div className="cb-done-row">
                  {revealable && <button type="button" className="cb-btn" data-testid="done-reveal" onClick={() => void window.openreel!.fs.revealInFolder(record.file)}>{t("Reveal in folder")}</button>}
                  {!revealable && file && <button type="button" className="cb-btn" data-testid="done-download" onClick={download}>{t("Download")}</button>}
                </div>
                <label className="cb-done-posted">
                  <input type="checkbox" data-testid="done-posted" checked={posted} onChange={() => togglePosted(projectId, postedDay)} />
                  {t("I posted it")}
                </label>
              </>
            )}
            {open > 0 && (
              <div className="cb-done-row" data-testid="done-open-items">
                <p style={{ margin: 0 }}>{open === 1 ? t("1 plan item still open") : t("{count} plan items still open", { count: open })}</p>
                <button type="button" className="cb-btn" data-testid="done-review" onClick={() => goToStep("check-cut", projectId)}>{t("Review")}</button>
              </div>
            )}
            {record && earlier && (
              <section className="cb-done-ask" aria-labelledby="done-vs-last-ask" data-testid="done-vs-last">
                <h3 id="done-vs-last-ask">{t("Was this one faster than the last?")} <span className="text-fg-2">{t("(optional)")}</span></h3>
                {answer ? (
                  <p role="status" data-testid="done-thanks" style={{ margin: 0 }}>{t("Thanks. Saved in this browser; Settings > Export my numbers shares it.")}</p>
                ) : (
                  <div className="cb-chips" role="group" aria-labelledby="done-vs-last-ask">
                    {VS_LAST.map((pick) => (
                      <button key={pick} type="button" className="cb-chip-pick" data-testid={`done-vs-last-${pick}`} onClick={() => { saveVsLast(projectId, pick); setAnswer(pick); }}>{t(VS_LAST_LABEL[pick])}</button>
                    ))}
                  </div>
                )}
              </section>
            )}
            {record && !earlier && (
              <section className="cb-done-ask" aria-labelledby="done-ask" data-testid="done-ask">
                <h3 id="done-ask">{t("Compared with how you usually make a video, this was…")} <span className="text-fg-2">{t("(optional)")}</span></h3>
                {answer ? (
                  <p role="status" data-testid="done-thanks" style={{ margin: 0 }}>{t("Thanks. Saved in this browser; Settings > Export my numbers shares it.")}</p>
                ) : (
                  <div className="cb-chips" role="group" aria-labelledby="done-ask">
                    {SPEEDS.map((speed) => (
                      <button key={speed} type="button" className="cb-chip-pick" data-testid={`done-speed-${speed}`} onClick={() => { saveNumber(projectId, speed); setAnswer(speed); }}>{t(SPEED_LABEL[speed])}</button>
                    ))}
                  </div>
                )}
              </section>
            )}
            <div className="cb-done-next">
              <button type="button" className="cb-btn cb-main" data-primary data-testid="done-plan-next" disabled={starting} onClick={() => void next()}>{starting ? t("Starting…") : t("Plan your next video")}</button>
              <a className="cb-fr-link inline-flex items-center" href="#/home" data-testid="done-home">{t("Back to Home")}</a>
              {error && <p role="alert" className="cb-home-error">{error}</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
