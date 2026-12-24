/** One line in the export dialog: "3 things still open · Review". It never blocks the export. */
import React, { useEffect } from "react";
import { useT } from "@openreel/i18n/react";
import { REVIEW_LENSES } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { openOf, useReview } from "../../../cut-review/review-store";
import { startPlanCheck, usePlanCheck } from "../../../video-plan/plan-check-store";
import { openCheck } from "../../../video-plan/plan-check-actions";
import "./check.css";

const NONE: ReturnType<typeof usePlanCheck.getState>["items"] = [];

export const PlanCheckExportLine: React.FC<{ onReview: () => void }> = ({ onReview }) => {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const items = usePlanCheck((s) => (s.projectId === projectId ? s.items : NONE));
  const review = useReview();
  useEffect(() => startPlanCheck(), []);
  const open = REVIEW_LENSES.map((lens) => ({ lens, n: openOf(lens, review, items).length })).filter((entry) => entry.n > 0);
  const count = open.reduce((sum, entry) => sum + entry.n, 0);
  if (!count) return null;
  return (
    <p className="cb-check-export" data-testid="export-plan-line">
      <span>{count === 1 ? t("1 thing still open in Check the cut") : t("{count} things still open in Check the cut", { count: String(count) })}</span>
      <span aria-hidden="true">·</span>
      <button type="button" data-testid="export-plan-review" onClick={() => { onReview(); openCheck(open[0].lens); }}>{t("Review")}</button>
    </p>
  );
};
