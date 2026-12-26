/** The top bar's "Check the cut" button, with the count of what is still open across the four lenses. */
import React, { useEffect } from "react";
import { ListChecks } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { REVIEW_LENSES } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { openOf, useReview } from "../../../cut-review/review-store";
import { startPlanCheck, usePlanCheck } from "../../../video-plan/plan-check-store";
import { openCheck, usePlanCheckPanelOpen } from "../../../video-plan/plan-check-actions";

export const PlanCheckButton: React.FC = () => {
  // With a plan there is always something to check against; without one, once there is a cut.
  const show = useProjectStore((s) => !!s.project.videoPlan || s.project.timeline.tracks.some((track) => track.clips.length > 0));
  return show ? <PlanCheckButtonInner /> : null;
};

const PlanCheckButtonInner: React.FC = () => {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const items = usePlanCheck((s) => (s.projectId === projectId ? s.items : NONE));
  const review = useReview();
  // The panel has its own main action while it is open: one orange button at a time.
  const panelOpen = usePlanCheckPanelOpen();
  useEffect(() => startPlanCheck(), []);
  const open = REVIEW_LENSES.reduce((sum, lens) => sum + openOf(lens, review, items).length, 0);
  return (
    <button
      type="button"
      className="cb-tb-btn"
      data-testid="plan-check-button"
      data-main={panelOpen ? undefined : ""}
      aria-expanded={panelOpen}
      data-open={open}
      title={t("Check the cut against your plan, a reel you studied, a first-time viewer and its sound")}
      onClick={() => openCheck()}
    >
      <ListChecks aria-hidden />
      {/* Open, its name is on the panel. */}
      <span className={panelOpen ? "sr-only" : undefined}>{t("Check the cut")}</span>
      {open > 0 && (
        <span className="cb-plan-count" data-testid="plan-check-count" aria-label={t("{count} open", { count: String(open) })}>{open}</span>
      )}
    </button>
  );
};

const NONE: ReturnType<typeof usePlanCheck.getState>["items"] = [];
