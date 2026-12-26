/**
 * The Plan lens of Check the cut (prompt 11's "Cut vs your plan", kept as it was). Clicking an item plays that line in
 * the editor's own viewer and selects its clips; "Use the plan" re-cuts that line only, and the change shows at once
 * where the person is working.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import type { CheckItem, ClipSpan } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { getSourceTranscriptStore } from "../../../stores/source-transcript-store";
import { useVideoPlan } from "../../../video-plan/plan-commands";
import { startPlanCheck, usePlanCheck } from "../../../video-plan/plan-check-store";
import { keepCut, markFine, previewLine, removeFromPlan, undoChange, useThePlan, type Done } from "../../../video-plan/plan-check-actions";
import { answerDecision } from "../../../video-plan/plan-build-apply";
import { chooseSpeech, assignClip } from "../../../video-plan/plan-choices";
import { clipStates } from "../../../video-plan/plan-matching";
import { ClipPicker, type PickerTarget } from "../plan/ClipPicker";
import { errorText, optionText } from "../cut/cut-words";
import { itemHeading, itemPlanCut, lineTitle, shortLabel, summaryText } from "./check-words";
import "./check.css";

/** Up to this many things show at once; more wait behind "3 more". */
const SHOWN = 2;

type Run = (work: () => Promise<Done>) => void;

/** Where on the timeline an item is, as 0:12.8: the exact moment the card points at. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;

/** One thing to look at. Closed it is its name; opened it says what the plan and the cut have, and what to do. */
const Card: React.FC<{ item: CheckItem; busy: boolean; run: Run; onAddClip: (item: CheckItem) => void; open: boolean; onOpen: () => void }> = ({ item, busy, run, onAddClip, open, onOpen }) => {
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
      if (item.params.left) {
        // Its clip is known and is not in the cut: somebody took it out, so the plan follows the cut.
        actions.push({ id: "plan", label: t("Put it back"), act: () => run(() => useThePlan(item.lineId!)) });
        actions.push({ id: "remove", label: t("Leave it out of the plan"), primary: true, act: () => run(() => removeFromPlan(item.lineId!)) });
      } else {
        actions.push({ id: "remove", label: t("Remove from plan"), act: () => run(() => removeFromPlan(item.lineId!)) });
        actions.push({ id: "add", label: t("Add a clip"), primary: true, act: () => onAddClip(item) });
      }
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
    <article className="cb-check-card" data-testid="check-item" data-kind={item.kind} data-state={item.state} data-item-id={item.id} data-line-id={item.lineId} data-opened={open || undefined}>
      {canPreview ? (
        <button type="button" className="cb-check-title" data-testid="check-item-preview" title={t("Play this line in the viewer")} aria-expanded={open} onClick={() => { onOpen(); previewLine(item.lineId!); }}>
          <span>{itemHeading(t, item)}</span>
          {item.start !== undefined && <span className="cb-check-at" data-testid="check-item-at">{clock(item.start)}</span>}
          <ChevronRight aria-hidden />
        </button>
      ) : (
        <button type="button" className="cb-check-title" data-testid="check-item-open" aria-expanded={open} onClick={onOpen}><span>{itemHeading(t, item)}</span><ChevronRight aria-hidden /></button>
      )}
      {open && <>
      {item.state === "info" && <p className="cb-check-info">{item.kind === "auto-change" ? t("Worth one look. Nothing you have to do.") : t("You chose this clip, so I left it.")}</p>}
      <p className="cb-check-line"><span>{t("Plan:")}</span> {plan}</p>
      <p className="cb-check-line"><span>{t("Cut:")}</span> {cut}</p>
      {actions.length > 0 && (
        <div className="cb-check-actions">
          {actions.map((action) => (
            <button key={action.id} type="button" className="cb-btn" data-primary={action.primary ? "" : undefined} data-fix={action.primary ? "" : undefined} data-testid={`check-${action.id}`} disabled={busy} onClick={action.act}>
              {action.label}
            </button>
          ))}
        </div>
      )}
      </>}
    </article>
  );
};

export const PlanLens: React.FC<{ onPicking: (open: boolean) => void }> = ({ onPicking }) => {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const state = useVideoPlan();
  const check = usePlanCheck();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  useEffect(() => startPlanCheck(), []);
  // The clip picker takes its own Esc first.
  useEffect(() => {
    onPicking(!!picker);
    return () => onPicking(false);
  }, [picker, onPicking]);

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
  const info = items.filter((item) => item.state === "info");
  const kept = items.filter((item) => item.state === "kept");
  // One at a time: the first open one, until another is chosen.
  const [openId, setOpenId] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const opened = items.some((item) => item.id === openId) ? openId : open[0]?.id ?? null;
  // What is still to do, so it adds up with the number on the tab; the notes come with it.
  const more = open.length - open.filter((item, i) => i === 0 || item.id === opened).length;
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
      return useThePlan(lineId, { keepClip: true });
    });
  };

  return (
    <>
      <p className={state && mine?.summary && open.length > 0 ? "sr-only" : "cb-check-summary"} data-testid="plan-check-summary">{!state ? t("This video has no plan yet.") : mine?.summary ? summaryText(t, mine.summary) : t("Checking…")}</p>
        {busy && <p className="cb-check-note" role="status">{t("Working on it…")}</p>}
        {error && <p className="cb-check-error" role="alert">{error}</p>}
        {(all || open.length + info.length <= SHOWN ? [...open, ...info] : [...open, ...info].filter((item, i) => i === 0 || item.id === opened)).map((item) => <Card key={item.id} item={item} busy={busy} run={run} onAddClip={addClip} open={opened === item.id || (all && (item.kind === "auto-change" || item.kind === "decision"))} onOpen={() => setOpenId(item.id)} />)}
        {!all && open.length + info.length > SHOWN && <button type="button" className="cb-btn cb-check-more" data-quiet data-testid="check-more" onClick={() => setAll(true)}>{more > 0 ? t("{count} more", { count: more }) : info.length === 1 ? t("1 note") : t("{count} notes", { count: info.length })}</button>}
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
                {kept.map((item) => <Card key={item.id} item={item} busy={busy} run={run} onAddClip={addClip} open={openId === item.id} onOpen={() => setOpenId(item.id)} />)}
              </>
            )}
          </details>
        )}
      {picker && (
        <ClipPicker
          target={picker}
          clips={clips}
          onSpan={(span: ClipSpan) => placeLine(picker.lineId, () => chooseSpeech(picker.lineId, span))}
          onClip={(mediaId: string) => placeLine(picker.lineId, () => assignClip(picker.lineId, mediaId, "speech"))}
          onClose={() => setPicker(null)}
        />
      )}
    </>
  );
};
