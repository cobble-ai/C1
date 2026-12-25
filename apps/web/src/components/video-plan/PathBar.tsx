/**
 * The path bar: one slim row under the top bar of every screen a video goes through,
 * Plan → Film → Clips → Check the plan → Cut → Check the cut → Export. One track with a piece for each step (prompt 28),
 * then this step's name and the next one's; the others say theirs when pointed at. Finished steps are filled dots and go back to their screen (the screens keep their state, so nothing is lost). A video that started with
 * "I've filmed it" shows Plan and Film as optional; a blank editor shows no path bar until it has a plan.
 * It replaces prompt 11's step pills, so there is one way to show progress.
 */
import React from "react";
import { ChevronRight } from "lucide-react";
import { openProblemReport } from "../../services/problem-log";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { useUIStore } from "../../stores/ui-store";
import { openPlanCheck } from "../../video-plan/plan-check-actions";
import { goFilm } from "../../video-plan/journey-actions";
import { pathSteps, showsPath, STEP_LABEL, type StageFacts, type StepId } from "../../video-plan/project-stage";
import { useOpenProjectFacts } from "../../video-plan/stage-facts";
import "../first-run/journey.css";

/** Where a finished step goes back to. */
export function goToStep(step: StepId, projectId: string): void {
  const id = encodeURIComponent(projectId);
  const hash: Record<StepId, string> = {
    plan: `#/project/${id}/script`,
    film: `#/project/${id}/film`,
    clips: `#/new-video?projectId=${id}`,
    "check-plan": `#/project/${id}/plan`,
    cut: "#/editor",
    "check-cut": "#/editor",
    export: "#/editor",
  };
  window.location.hash = hash[step];
  if (step === "check-cut") window.setTimeout(() => openPlanCheck(), 300);
  if (step === "export") window.setTimeout(() => useUIStore.getState().openModal("export"), 300);
}

export const PathBarView: React.FC<{ facts: StageFacts; current: StepId; projectId?: string; /** The quiet way to the report, on screens with no menu of their own. */ help?: boolean }> = ({ facts, current, projectId, help }) => {
  const t = useT();
  if (!showsPath(facts)) return null;
  const steps = pathSteps(facts, current);
  // The one after this is named too, so the dots say where the video goes next.
  const next = steps[steps.findIndex((step) => step.state === "current") + 1]?.id;
  const names = [current, next].filter((id): id is StepId => Boolean(id)).map((id) => t(STEP_LABEL[id]));
  return (
    <nav className="cb-path" aria-label={t("Where this video is")} data-testid="path-bar" data-current={current}>
      <ol>
        {steps.map((step) => {
          const label = t(STEP_LABEL[step.id]);
          const inner = (
            <>
              <span className="cb-path-piece" aria-hidden /><span className="sr-only">{label}</span>
              {step.state === "optional" && <span className="sr-only"> {t("(optional)")}</span>}
            </>
          );
          return (
            <li key={step.id} data-testid={`path-${step.id}`} data-state={step.state} data-next={step.id === next || undefined}>
              {step.state === "done" && projectId ? (
                <button type="button" className="cb-path-step" data-state="done" title={label} aria-label={t("{step}: done. Go back to it", { step: label })} onClick={() => goToStep(step.id, projectId)}>{inner}</button>
              ) : step.id === "film" && current === "plan" && step.state === "todo" && projectId ? (
                // Prompt 20: Ready to edit replaced Ready to film; the shot checklist stays one click away here.
                <button type="button" className="cb-path-step" data-state="todo" data-testid="path-film-open" title={label} aria-label={t("Film: open the shot checklist")} onClick={() => goFilm(projectId)}>{inner}</button>
              ) : (
                <span className="cb-path-step" data-state={step.state} aria-current={step.state === "current" ? "step" : undefined} title={step.state === "optional" ? `${label}. ${t("Optional: you filmed first")}` : label}>{inner}</span>
              )}
            </li>
          );
        })}
      </ol>
      <span className="cb-path-now" aria-hidden><b>{names[0]}</b>{names[1] && <><ChevronRight />{names[1]}</>}</span>
      {help && <button type="button" className="cb-path-help" data-testid="something-wrong" onClick={openProblemReport}>{t("Something wrong?")}</button>}
    </nav>
  );
};

/** The path bar for the open project. `facts` overrides it (New video before its project exists). */
export const PathBar: React.FC<{ current: StepId; facts?: StageFacts; help?: boolean }> = ({ current, facts, help = true }) => {
  const open = useOpenProjectFacts();
  const projectId = useProjectStore((s) => (s.hasOpenProject ? s.project.id : undefined));
  return <PathBarView facts={facts ?? open} current={current} projectId={facts ? undefined : projectId} help={help} />;
};
