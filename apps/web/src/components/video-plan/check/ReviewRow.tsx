/** The findings on the timeline: a marker at each one's moment, in a row above the tracks. Follows the cut as it changes. */
import React, { useMemo } from "react";
import { TriangleAlert } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { momentText, REVIEW_LENSES, type Finding } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { openOf, placedNow, useReview } from "../../../cut-review/review-store";
import { playFinding } from "../../../cut-review/play-finding";
import { usePlanCheck } from "../../../video-plan/plan-check-store";
import { openCheck } from "../../../video-plan/plan-check-actions";
import { findingText, lensName } from "./finding-words";
import { PLAN_ROW_HEIGHT } from "./PlanTimelineRow";
import "./check.css";

/** The open findings where they are now. The plan's own row already shows the plan's, so they are not marked twice. */
export function useMarkedFindings(): Finding[] {
  const project = useProjectStore((s) => s.project);
  const state = useReview();
  const items = usePlanCheck((s) => s.items);
  return useMemo(
    () => REVIEW_LENSES.filter((lens) => lens !== "plan").flatMap((lens) => openOf(lens, state, items)).flatMap((finding) => placedNow(finding, state, project) ?? []).sort((a, b) => a.at - b.at),
    [project, state, items],
  );
}

export const ReviewRow: React.FC<{ headerWidth: number; pixelsPerSecond: number; width: number; scrollX: number }> = ({ headerWidth, pixelsPerSecond, width, scrollX }) => {
  const t = useT();
  const found = useMarkedFindings();
  const selected = useReview((s) => s.selected);
  if (!found.length) return null;
  // Markers closer than their own width would hide each other: each one after the first moves right to stay clickable.
  let last = -Infinity;
  return (
    <div className="flex shrink-0" data-testid="review-row-line">
      <div style={{ width: headerWidth, height: PLAN_ROW_HEIGHT }} className="cb-plan-row-head shrink-0 border-b border-r border-border bg-bg-1">{t("Check")}</div>
      <div className="flex-1 overflow-hidden relative border-b border-border bg-tl-bg" style={{ height: PLAN_ROW_HEIGHT }} data-testid="review-row">
        <div className="relative h-full" style={{ width, transform: `translateX(${-scrollX}px)` }}>
          {found.map((finding) => {
            const left = Math.max(finding.at * pixelsPerSecond, last + 24, 12);
            last = left;
            const label = `${momentText(finding.at)} · ${lensName(t, finding.lens)}: ${findingText(t, finding)}`;
            return (
              <button key={finding.id} type="button" className="cb-review-mark" data-testid="review-marker" data-lens={finding.lens} data-finding-id={finding.id} data-at={finding.at}
                aria-current={selected === finding.id ? "true" : undefined} aria-label={label} title={label} style={{ left }}
                onClick={(event) => { event.stopPropagation(); openCheck(finding.lens); playFinding(finding); }}>
                <TriangleAlert aria-hidden />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
