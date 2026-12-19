/** The top bar's "Check against plan" button, with the count of open items, or "Matches your plan" when none are open. */
import React, { useEffect } from "react";
import { ListChecks } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { startPlanCheck, usePlanCheck } from "../../../video-plan/plan-check-store";
import { openPlanCheck } from "../../../video-plan/plan-check-actions";

export const PlanCheckButton: React.FC = () => {
  const hasPlan = useProjectStore((s) => !!s.project.videoPlan);
  return hasPlan ? <PlanCheckButtonInner /> : null;
};

const PlanCheckButtonInner: React.FC = () => {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const summary = usePlanCheck((s) => (s.projectId === projectId ? s.summary : null));
  useEffect(() => startPlanCheck(), []);
  const open = summary?.open ?? 0;
  const matches = !!summary && open === 0;
  return (
    <button
      type="button"
      className="cb-tb-btn"
      data-testid="plan-check-button"
      data-main
      data-open={open}
      title={t("Compare the cut with your plan")}
      onClick={openPlanCheck}
    >
      <ListChecks aria-hidden />
      {matches ? t("Matches your plan") : t("Check against plan")}
      {!matches && open > 0 && (
        <span className="cb-plan-count" data-testid="plan-check-count" aria-label={t("{count} open", { count: String(open) })}>{open}</span>
      )}
    </button>
  );
};
