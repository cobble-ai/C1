/**
 * Cut vs your plan: a large panel over the editor's right side (not a screen of its own), so the viewer and the timeline
 * stay in sight. Clicking an item plays that line in the editor's own viewer and selects its clips; "Use the plan"
 * re-cuts that line only, and the change shows at once where the person is working. Opened from the top bar, the Plan
 * tab, the export dialog or an agent with the window event "cobble:plan-check".
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, X } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import type { CheckItem, ClipSpan } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { getSourceTranscriptStore } from "../../../stores/source-transcript-store";
import { useVideoPlan } from "../../../video-plan/plan-commands";
import { startPlanCheck, usePlanCheck } from "../../../video-plan/plan-check-store";
import { keepCut, markFine, previewLine, removeFromPlan, undoChange, usePlanCheckOpen, useThePlan, type Done } from "../../../video-plan/plan-check-actions";
import { answerDecision } from "../../../video-plan/plan-build-apply";
import { chooseSpeech, assignClip } from "../../../video-plan/plan-choices";
import { clipStates } from "../../../video-plan/plan-matching";
import { ClipPicker, type PickerTarget } from "../plan/ClipPicker";
import { errorText, optionText } from "../cut/cut-words";
import { itemHeading, itemPlanCut, lineTitle, shortLabel, summaryText } from "./check-words";
import "./check.css";
import { Mascot } from "../../brand/Mascot";

type Run = (work: () => Promise<Done>) => void;

/** Where on the timeline an item is, as 0:12.8: the exact moment the card points at. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;

const Card: React.FC<{ item: CheckItem; busy: boolean; run: Run; onAddClip: (item: CheckItem) => void; mascot?: boolean }> = ({ item, busy, run, onAddClip, mascot }) => {
  const t = useT();
  const { plan, cut } = itemPlanCut(t, item);
  const canPreview = item.lineId && item.start !== undefined;
  const actions: Array<{ id: string; label: string; primary?: boolean; act: () => void }> = [];
  if (item.state === "open") {
    if (item.kind === "layout" || item.kind === "text" || item.kind === "clip") {
      actions.push({ id: "keep", label: t("Keep the cut"), act: () => run(() => keepCut(item)) });
      actions.push({ id: "plan", label: t("Use the plan"), primary: true, act: () => run(() => useThePlan(item.lineId!)) });
    } else if (item.kind === "order") {
      actions.push({ id: "keep", label: t("Keep the cut"), act: () => run(() => keepCut(item)) });
    } else if (item.kind === "missing") {
      actions.push({ id: "remove", label: t("Remove from plan"), act: () => run(() => removeFromPlan(item.lineId!)) });
      actions.push({ id: "add", label: t("Add a clip"), primary: true, act: () => onAddClip(item) });
    } else if (item.kind === "auto-change") {
      actions.push({ id: "undo", label: t("Undo it"), act: () => run(() => undoChange(item.autoChangeId!)) });
      actions.push({ id: "fine", label: t("Fine"), primary: true, act: () => run(() => markFine(item.autoChangeId!)) });
    } else if (item.kind === "decision") {
      for (const option of [...(item.options ?? [])].sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended))) {
        actions.push({
          id: `option-${option.id}`,
          label: option.recommended ? t("{option} (recommended)", { option: optionText(t, option.label) }) : optionText(t, option.label),
          primary: option.id === item.params.answer,
          act: () => run(async () => {
            const outcome = await answerDecision(item.decisionId!, option.id);
            return outcome.ok ? { ok: true } : { ok: false, error: outcome.error };
          }),
        });
      }
    }
  }
  return (
    <article className="cb-check-card" data-testid="check-item" data-kind={item.kind} data-state={item.state} data-item-id={item.id} data-line-id={item.lineId}>
      {canPreview ? (
        <button type="button" className="cb-check-title" data-testid="check-item-preview" title={t("Play this line in the viewer")} onClick={() => previewLine(item.lineId!)}>
          <span>{itemHeading(t, item)}</span>
          {item.start !== undefined && <span className="cb-check-at" data-testid="check-item-at">{clock(item.start)}</span>}
          <ChevronRight aria-hidden />
        </button>
      ) : (
        <h3 className="cb-check-title">{itemHeading(t, item)}</h3>
      )}
      {item.state === "info" && <p className="cb-check-info">{item.kind === "auto-change" ? t("Look at this shot once; it is not counted.") : t("You chose this clip, so it is not counted.")}</p>}
      <p className="cb-check-line"><span>{t("Plan:")}</span> {plan}</p>
      {mascot ? (
        // Needs you: the mascot, interested, beside the missing line's message.
        <div className="cb-check-mascot">
          <p className="cb-check-line"><span>{t("Cut:")}</span> {cut}</p>
          <Mascot mood="interested" size={44} testId="check-mascot" />
        </div>
      ) : (
        <p className="cb-check-line"><span>{t("Cut:")}</span> {cut}</p>
      )}
      {actions.length > 0 && (
        <div className="cb-check-actions">
          {actions.map((action) => (
            <button key={action.id} type="button" className="cb-btn" data-primary={action.primary ? "" : undefined} data-testid={`check-${action.id}`} disabled={busy} onClick={action.act}>
              {action.label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
};

export const PlanCheckPanel: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const state = useVideoPlan();
  const check = usePlanCheck();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => startPlanCheck(), []);
  // Set up once: focus the panel, close on Esc (the clip picker takes its own Esc first), give the focus back on close.
  const pickerOpen = useRef(false);
  pickerOpen.current = !!picker;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pickerOpen.current) {
        event.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const run: Run = useCallback((work) => {
    setBusy(true);
    setError("");
    void work().then((outcome) => {
      setBusy(false);
      if (!outcome.ok) setError(errorText(t, outcome.error));
    });
  }, [t]);

  const mine = check.projectId === projectId ? check : null;
  const items = mine?.items ?? [];
  const open = items.filter((item) => item.state === "open");
  // One mascot in the panel: wow when the cut matches the plan, interested beside the first missing line's message.
  const allMatched = !!state && !!mine?.summary && open.length === 0;
  const firstMissing = open.find((item) => item.kind === "missing")?.id;
  const info = items.filter((item) => item.state === "info");
  const kept = items.filter((item) => item.state === "kept");
  const matching = (mine?.lines ?? []).filter((line) => line.mark === "match");
  const lineText = useMemo(() => new Map((state?.plan.lines ?? []).map((line) => [line.id, line.text])), [state?.plan.lines]);

  const addClip = (item: CheckItem) => {
    const match = state?.matches.find((m) => m.lineId === item.lineId);
    setPicker({ lineId: item.lineId!, label: lineTitle(t, item.label), slot: "speech", candidates: match?.candidates ?? [] });
  };
  const clips = useMemo(() => {
    if (!picker) return [];
    const { project } = useProjectStore.getState();
    return clipStates(project.mediaLibrary.items, project.videoPlan, getSourceTranscriptStore().getState().entries);
  }, [picker]);
  const placeLine = (lineId: string, choose: () => Promise<{ success: boolean; error?: { message?: string } }>) => {
    setPicker(null);
    run(async () => {
      const chosen = await choose();
      if (!chosen.success) return { ok: false, error: chosen.error?.message ?? t("That clip could not be used. Pick another clip.") };
      return useThePlan(lineId);
    });
  };

  return createPortal(
    <aside
      ref={panel}
      tabIndex={-1}
      className="cb-check-panel"
      role="complementary"
      aria-labelledby="plan-check-title"
      data-testid="plan-check-panel"
    >
      <header className="cb-check-head">
        <div className="min-w-0 flex-1">
          <h2 id="plan-check-title">{t("Cut vs your plan")}</h2>
          <div className="cb-check-mascot">
            <p className="cb-check-summary" data-testid="plan-check-summary">{!state ? t("This video has no plan yet.") : mine?.summary ? summaryText(t, mine.summary) : t("Checking…")}</p>
            {/* Everything matched: the mascot's wow, beside the words that say so. */}
            {allMatched && <Mascot mood="wow" size={44} testId="check-mascot" />}
          </div>
        </div>
        <button type="button" className="cb-check-close" aria-label={t("Close")} title={t("Close")} onClick={onClose}><X aria-hidden /></button>
      </header>
      <div className="cb-check-body">
        {busy && <p className="cb-check-note" role="status">{t("Working on it…")}</p>}
        {error && <p className="cb-check-error" role="alert">{error}</p>}
        {open.map((item) => <Card key={item.id} item={item} busy={busy} run={run} onAddClip={addClip} mascot={item.id === firstMissing} />)}
        {info.map((item) => <Card key={item.id} item={item} busy={busy} run={run} onAddClip={addClip} />)}
        {state && (matching.length > 0 || kept.length > 0) && (
          <details className="cb-check-matching" data-testid="plan-check-matching">
            <summary>{matching.length === 1 ? t("1 line matches the plan") : t("{count} lines match the plan", { count: String(matching.length) })}</summary>
            <ul>
              {matching.map((line) => (
                <li key={line.lineId}>
                  <button type="button" className="cb-check-match" onClick={() => previewLine(line.lineId)}>
                    <span className="cb-plan-label">{shortLabel(t, line.label)}</span>
                    <span className="cb-plan-text">{lineText.get(line.lineId) || t("No words")}</span>
                  </button>
                </li>
              ))}
            </ul>
            {kept.length > 0 && (
              <>
                <h3 className="cb-check-kept-head">{t("Kept as cut, or marked fine")}</h3>
                {kept.map((item) => <Card key={item.id} item={item} busy={busy} run={run} onAddClip={addClip} />)}
              </>
            )}
          </details>
        )}
      </div>
      {picker && (
        <ClipPicker
          target={picker}
          clips={clips}
          onSpan={(span: ClipSpan) => placeLine(picker.lineId, () => chooseSpeech(picker.lineId, span))}
          onClip={(mediaId: string) => placeLine(picker.lineId, () => assignClip(picker.lineId, mediaId, "speech"))}
          onClose={() => setPicker(null)}
        />
      )}
    </aside>,
    document.body,
  );
};

/** Opens the panel on "cobble:plan-check"; closes it when the project changes. */
export const PlanCheckHost: React.FC = () => {
  const [open, setOpen] = useState(false);
  const projectId = useProjectStore((s) => s.project.id);
  useEffect(() => setOpen(false), [projectId]);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("cobble:plan-check", show);
    return () => window.removeEventListener("cobble:plan-check", show);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    usePlanCheckOpen.setState({ open });
    return () => usePlanCheckOpen.setState({ open: false });
  }, [open]);
  return open ? <PlanCheckPanel onClose={close} /> : null;
};
