/** One finding: when it is, what it is in a sentence, the number behind it, and Fix or Ignore. */
import React from "react";
import { Check, ChevronRight, TriangleAlert } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import type { Finding } from "@openreel/core";
import { fixFinding, ignoreFinding, placedNow, undoFix, useReview } from "../../../cut-review/review-store";
import { playFinding } from "../../../cut-review/play-finding";
import { useProjectStore } from "../../../stores/project-store";
import { errorText } from "../cut/cut-words";
import { findingText, fixLabel, spanText } from "./finding-words";

/** "-23.1 LUFS", "2 s". */
const withUnit = (value: number, unit?: string) => `${value}${unit ? ` ${unit}` : ""}`;

export const FindingCard: React.FC<{ finding: Finding; ignored?: boolean }> = ({ finding, ignored }) => {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const state = useReview();
  const now = placedNow(finding, state, project);
  const fixed = state.fixed[finding.id];
  const busy = state.fixing === finding.id;
  const error = state.fixError?.id === finding.id ? state.fixError.text : "";
  const text = findingText(t, finding);
  return (
    <article className="cb-check-card cb-find" data-testid="finding" data-lens={finding.lens} data-kind={finding.kind} data-finding-id={finding.id} data-top={finding.top ? "" : undefined}
      data-state={ignored ? "ignored" : fixed ? fixed.kind : "open"} data-at={now?.at} aria-current={state.selected === finding.id ? "true" : undefined}>
      <button type="button" className="cb-find-title" data-testid="finding-play" disabled={!now} title={t("Play this moment")} onClick={() => now && playFinding(now)}>
        {fixed?.kind === "changed" ? <Check aria-hidden className="cb-find-ok" /> : <TriangleAlert aria-hidden className="cb-find-warn" />}
        <span>{text}</span>
        <span className="cb-check-at" data-testid="finding-at">{now ? spanText(now) : "–"}</span>
        <ChevronRight aria-hidden />
      </button>
      {!now && !fixed && <p className="cb-check-info">{t("That moment is not in the cut any more. Run it again.")}</p>}
      {finding.detail && <p className="cb-check-info" data-testid="finding-detail">{finding.detail}</p>}
      {fixed?.kind === "changed" && (
        <p className="cb-find-done" role="status" data-testid="finding-fixed">
          {fixed.before !== undefined && fixed.after !== undefined
            ? <>{t("Done. Before {before}, now {after}.", { before: withUnit(fixed.before, fixed.unit), after: withUnit(fixed.after, fixed.unit) })}</>
            : t("Done.")}
        </p>
      )}
      {fixed?.kind === "asked" && <p className="cb-find-done" role="status" data-testid="finding-asked">{t("Claude has it in the chat. When the change is in, run it again.")}</p>}
      {busy && <p className="cb-check-note" role="status">{t("Working on it…")}</p>}
      {error && <p className="cb-check-error" role="alert">{errorText(t, error)}</p>}
      <div className="cb-check-actions">
        {ignored ? (
          <button type="button" className="cb-btn" data-testid="finding-unignore" onClick={() => ignoreFinding(finding.id, false)}>{t("Bring it back")}</button>
        ) : fixed?.kind === "changed" ? (
          <button type="button" className="cb-btn" data-testid="finding-undo" onClick={() => void undoFix(finding.id)}>{t("Undo")}</button>
        ) : (
          <>
            {finding.fix && <button type="button" className="cb-btn" data-testid="finding-fix" disabled={!!state.fixing || !now} onClick={() => void fixFinding(finding.id)}>{fixLabel(t, finding)}</button>}
            <button type="button" className="cb-btn" data-quiet data-testid="finding-ignore" disabled={busy} onClick={() => ignoreFinding(finding.id)}>{t("Ignore")}</button>
          </>
        )}
      </div>
    </article>
  );
};
