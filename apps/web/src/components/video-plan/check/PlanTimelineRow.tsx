/**
 * The plan row above the tracks: one segment per plan line over the time its tagged clips cover, labelled Hook, 1, 2…,
 * End, coloured by the plan check's mark (the palette's warning and error colours), the selected line outlined. The
 * segments are read from the clips' tags after every edit, so they follow the clips when the person edits by hand.
 */
import React, { useEffect } from "react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { startPlanCheck, usePlanCheck, usePlanLineUi } from "../../../video-plan/plan-check-store";
import { goToLine } from "../../../video-plan/plan-check-actions";
import { lineTitle, markText, shortLabel } from "./check-words";
import "./check.css";

/** Height of the plan row, on the 4 px grid. */
export const PLAN_ROW_HEIGHT = 28;

/** Whether the open project has a plan (the row and its header only show then). */
export const useHasPlan = () => useProjectStore((s) => !!s.project.videoPlan);

/** Outlines the hovered line's clips on the timeline (they carry data-timeline-item-id). */
export const PlanHoverStyle: React.FC = () => {
  const hovered = usePlanLineUi((s) => s.hovered);
  const line = usePlanCheck((s) => s.lines.find((l) => l.lineId === hovered));
  if (!line?.clipIds.length) return null;
  const selector = line.clipIds.map((id) => `[data-timeline-item-id="${CSS.escape(id)}"]`).join(",");
  return <style data-testid="plan-hover-style">{`${selector}{outline:2px solid var(--accent);outline-offset:-2px;z-index:5}`}</style>;
};

export const PlanRowHeader: React.FC<{ width: number }> = ({ width }) => {
  const t = useT();
  return (
    <div style={{ width, height: PLAN_ROW_HEIGHT }} className="cb-plan-row-head shrink-0 border-b border-r border-border bg-bg-1" data-testid="plan-row-head">
      {t("Plan")}
    </div>
  );
};

export const PlanTimelineRow: React.FC<{ pixelsPerSecond: number; width: number; scrollX: number }> = ({ pixelsPerSecond, width, scrollX }) => {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const check = usePlanCheck();
  const selected = usePlanLineUi((s) => s.selected);
  const setHovered = usePlanLineUi((s) => s.setHovered);
  useEffect(() => startPlanCheck(), []);
  const lines = check.projectId === projectId ? check.lines.filter((line) => line.start !== undefined && line.end !== undefined) : [];
  return (
    <div className="flex-1 overflow-hidden relative border-b border-border bg-tl-bg" style={{ height: PLAN_ROW_HEIGHT }} data-testid="plan-row">
      <div className="relative h-full" style={{ width, transform: `translateX(${-scrollX}px)` }}>
        {lines.map((line) => (
          <button
            key={line.lineId}
            type="button"
            className="cb-plan-seg"
            data-testid={`plan-seg-${line.lineId}`}
            data-mark={line.mark}
            data-severity={line.severity}
            data-start={line.start}
            data-end={line.end}
            aria-current={selected === line.lineId ? "true" : undefined}
            aria-label={`${lineTitle(t, line.label)}: ${markText(t, line.mark)}`}
            title={`${lineTitle(t, line.label)}: ${markText(t, line.mark)}`}
            style={{ left: line.start! * pixelsPerSecond, width: Math.max(4, (line.end! - line.start!) * pixelsPerSecond - 2) }}
            onClick={(event) => {
              event.stopPropagation();
              goToLine(line.lineId);
            }}
            onMouseEnter={() => setHovered(line.lineId)}
            onMouseLeave={() => setHovered(null)}
          >
            <span className="truncate">{shortLabel(t, line.label)}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
