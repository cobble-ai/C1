/** One line in the export dialog: "N plan items still open · Review". It never blocks the export. */
import React, { useEffect } from "react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { startPlanCheck, usePlanCheck } from "../../../video-plan/plan-check-store";
import { openPlanCheck } from "../../../video-plan/plan-check-actions";
import "./check.css";

export const PlanCheckExportLine: React.FC<{ onReview: () => void }> = ({ onReview }) => {
  const hasPlan = useProjectStore((s) => !!s.project.videoPlan);
  return hasPlan ? <Line onReview={onReview} /> : null;
};

const Line: React.FC<{ onReview: () => void }> = ({ onReview }) => {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const open = usePlanCheck((s) => (s.projectId === projectId ? s.summary?.open ?? 0 : 0));
  useEffect(() => startPlanCheck(), []);
  if (!open) return null;
  return (
    <p className="cb-check-export" data-testid="export-plan-line">
      <span>{open === 1 ? t("1 plan item still open") : t("{count} plan items still open", { count: String(open) })}</span>
      <span aria-hidden="true">·</span>
      <button type="button" data-testid="export-plan-review" onClick={() => { onReview(); openPlanCheck(); }}>{t("Review")}</button>
    </p>
  );
};
