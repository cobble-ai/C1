/**
 * The Plan tab in the editor's left panel: the plan's lines in order, each with its mark (✓ matches the plan, ≠ differs,
 * – no clip). Clicking a line moves the playhead to its start and selects its clips; hovering highlights them on the
 * timeline. Marks come from the plan check, which re-runs after every edit and never changes the timeline.
 */
import React, { useEffect, useState } from "react";
import { FileText, RefreshCw } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { useRouter } from "../../../hooks/use-router";
import { useVideoPlan } from "../../../video-plan/plan-commands";
import { startPlanCheck, usePlanCheck, usePlanLineUi } from "../../../video-plan/plan-check-store";
import { goToLine, openPlanCheck, recutChangedLines } from "../../../video-plan/plan-check-actions";
import { LayoutIcon } from "../script/LayoutIcon";
import { errorText } from "../cut/cut-words";
import { MARK_GLYPH, markText, shortLabel, summaryText } from "./check-words";
import "./check.css";

export const PlanTab: React.FC = () => {
  const t = useT();
  const { navigate } = useRouter();
  const projectId = useProjectStore((s) => s.project.id);
  const state = useVideoPlan();
  const check = usePlanCheck();
  const selected = usePlanLineUi((s) => s.selected);
  const setHovered = usePlanLineUi((s) => s.setHovered);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => startPlanCheck(), []);
  useEffect(() => () => setHovered(null), [setHovered]);

  if (!state) {
    return (
      <div className="cb-plan-tab" data-testid="plan-tab">
        <p className="cb-plan-empty">{t("This video has no plan yet.")}</p>
        <button type="button" className="cb-btn" onClick={() => navigate("plan", { projectId })}>{t("Make a plan")}</button>
      </div>
    );
  }
  const marks = new Map(check.projectId === projectId ? check.lines.map((line) => [line.lineId, line]) : []);
  const changed = check.projectId === projectId ? check.changed : [];
  const recut = async () => {
    setBusy(true);
    setMessage("");
    const outcome = await recutChangedLines();
    setBusy(false);
    setMessage(!outcome.ok ? errorText(t, outcome.error) : outcome.lines === 1 ? t("Re-cut 1 line.") : t("Re-cut {count} lines.", { count: String(outcome.lines ?? 0) }));
  };

  return (
    <div className="cb-plan-tab" data-testid="plan-tab">
      <div className="cb-plan-tab-actions">
        <button type="button" className="cb-btn" data-testid="plan-edit-script" onClick={() => navigate("script", { projectId })}>
          <FileText aria-hidden />{t("Edit script")}
        </button>
        {check.built && changed.length > 0 && (
          <button type="button" className="cb-btn" data-primary="" data-testid="plan-recut-changed" disabled={busy} onClick={() => void recut()}>
            <RefreshCw aria-hidden />{t("Re-cut changed lines")}
          </button>
        )}
      </div>
      <ol className="cb-plan-lines" aria-label={t("Plan lines")}>
        {state.plan.lines.map((line) => {
          const mark = marks.get(line.id);
          const kind = mark?.mark ?? "none";
          return (
            <li key={line.id}>
              <button
                type="button"
                className="cb-plan-line"
                data-testid={`plan-line-${line.id}`}
                data-mark={kind}
                data-severity={mark?.severity}
                aria-current={selected === line.id ? "true" : undefined}
                onClick={() => goToLine(line.id)}
                onMouseEnter={() => setHovered(line.id)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(line.id)}
                onBlur={() => setHovered(null)}
              >
                <span className="cb-plan-mark" data-testid="plan-line-mark" aria-hidden="true">{MARK_GLYPH[kind]}</span>
                <span className="sr-only">{markText(t, kind)}</span>
                <span className="cb-plan-label">{shortLabel(t, mark?.label ?? (line.role === "hook" ? "Hook" : line.role === "end" ? "End" : ""))}</span>
                <span className="cb-plan-text">{line.text || t("No words")}</span>
                <LayoutIcon layout={line.layout} />
              </button>
            </li>
          );
        })}
      </ol>
      {busy && <p className="cb-plan-note" role="status">{t("Re-cutting changed lines…")}</p>}
      {message && <p className="cb-plan-note" role="status">{message}</p>}
      {check.summary && check.projectId === projectId && (
        <div className="cb-plan-foot">
          <p className="cb-plan-note" title={summaryText(t, check.summary)}>{check.summary.open === 0 ? summaryText(t, check.summary) : t("{matching} of {lines} match", { matching: String(check.summary.matching), lines: String(check.summary.lines) })}</p>
          {check.summary.open > 0 && <button type="button" className="cb-btn" onClick={openPlanCheck}>{t("Review")}</button>}
        </div>
      )}
    </div>
  );
};
