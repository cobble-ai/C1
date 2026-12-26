/**
 * The Plan screen (#/project/<id>/plan): each line of the video plan with the clip that says it, the picture its
 * layout needs, and what is left over. The path bar's Check the plan step.
 */
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Palette, Sparkles } from "lucide-react";
import { lineLabels, matchCounts, needsPicture, unusedMedia, type ClipSpan, type LineMatch } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { useStyleStore } from "../../stores/style-store";
import { useSourceTranscripts } from "../../stores/source-transcript-store";
import { useRouter } from "../../hooks/use-router";
import { useVideoPlan } from "../../video-plan/plan-commands";
import { clipStates, startPlanMatching, transcribingProgress, type ClipState } from "../../video-plan/plan-matching";
import { assignClip, chooseSpeech, draftFromClips, dropLine, editLineText, moveLine, reorderLines, setLineLayout } from "../../video-plan/plan-choices";
import { getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../agent-bridge/client";
import { errorText, lineName } from "./cut/cut-words";
import { ClipPicker, type PickerTarget } from "./plan/ClipPicker";
import { ClipThumb } from "./plan/ClipThumb";
import { canTidy, freshDrafts, restoreDraft, stopTidy, tidyDraft, useTidy } from "../../video-plan/tidy-draft";
import { installAgentPanel, usePanel } from "../../agent-bridge/agent-panel";
import { CLIP_DRAG, PlanRow, type RowActions } from "./plan/PlanRow";
import "./plan/plan.css";
import { goAddClips } from "../../video-plan/journey-actions";
import { PathBar } from "./PathBar";
import { Cobble } from "../brand/Cobble";
import { TourMark } from "./TourMark";

const StyleHost = lazy(() => import("../editor/StyleView").then((m) => ({ default: m.StyleHost })));

const KIND_WORD = (t: (s: string) => string, kind: ClipState["kind"]) =>
  kind === "talking" ? t("Talking") : kind === "screen" ? t("Screen") : kind === "broll" ? t("B-roll") : t("Transcribing");


export const PlanScreen: React.FC<{ projectId?: string }> = () => {
  const t = useT();
  const { navigate } = useRouter();
  const state = useVideoPlan();
  const project = useProjectStore((s) => s.project);
  const entries = useSourceTranscripts((s) => s.entries);
  const styleName = useStyleStore((s) => s.styles.find((x) => x.id === s.activeId)?.name ?? null);
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot);
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** The words of a line just taken out, with Undo beside them. */
  const [taken, setTaken] = useState<string | null>(null);
  const tidy = useTidy();
  const tidying = tidy.projectId === project.id ? tidy.state : "idle";
  const claudeReady = usePanel((panel) => panel.cli?.state === "ready");
  const [announce, setAnnounce] = useState("");

  useEffect(() => startPlanMatching(), []);
  // This screen kept no connection of its own: Claude went to sleep between New video and the editor (prompt 29).
  useEffect(() => { installAgentPanel(); return startAgentBridge(); }, []);
  // Every clip with sound is transcribed without being asked (the editor's own queue), here too.
  useEffect(() => {
    void import("../../services/auto-transcribe").then((m) => m.startAutoTranscribe());
    void import("../../services/shots/shot-log").then((m) => m.startShotLog());
  }, []);

  const clips = useMemo(() => clipStates(project.mediaLibrary.items, state, entries), [project.mediaLibrary.items, state, entries]);
  const clipsById = useMemo(() => new Map(clips.map((c) => [c.media.id, c])), [clips]);
  const lines = state?.plan.lines ?? [];
  const labels = useMemo(() => lineLabels(lines), [lines]);
  const matchOf = useMemo(() => new Map((state?.matches ?? []).map((m) => [m.lineId, m])), [state?.matches]);
  const ordered: LineMatch[] = lines.map((l) => matchOf.get(l.id)).filter((m): m is LineMatch => Boolean(m));
  const counts = matchCounts(ordered);
  const unused = unusedMedia(ordered, clips.filter((c) => c.kind !== null).map((c) => c.media.id));
  const waiting = clips.filter((c) => c.waiting).length;
  const transcribing = transcribingProgress(clips);
  const withSpeech = ordered.filter((m) => m.speech && m.status !== "missing").length;
  const missingLines = lines.filter((l) => (matchOf.get(l.id)?.status ?? "missing") === "missing");

  const report = (result: { success: boolean; error?: { message: string } }) => {
    if (!result.success && result.error) setMessage(errorText(t, result.error.message));
  };
  const actions: RowActions = useMemo(
    () => ({
      editText: (lineId, text) => void editLineText(lineId, text).then(report),
      setLayout: (lineId, layout) => void setLineLayout(lineId, layout).then(report),
      choose: (lineId, span) => void chooseSpeech(lineId, span).then(report),
      drop: (lineId) => {
        const words = lines.find((line) => line.id === lineId)?.text ?? "";
        void dropLine(lineId).then((result) => { report(result); if (result.success) setTaken(words); });
      },
      openPicker: (target) => setPicker(target),
      dropClip: (lineId, mediaId, slot) => {
        const clip = clipsById.get(mediaId);
        const line = lines.find((l) => l.id === lineId);
        // A screen or B-roll clip dropped on a line that needs a picture goes in its picture slot.
        const where = slot === "picture" || (clip && clip.kind !== "talking" && clip.kind !== null && line && needsPicture(line.layout)) ? "picture" : "speech";
        void assignClip(lineId, mediaId, where).then(report);
      },
      dropLineBefore: (dragged, before) => {
        const ids = lines.map((l) => l.id).filter((id) => id !== dragged);
        ids.splice(ids.indexOf(before), 0, dragged);
        void reorderLines(ids).then(report);
      },
      move: (lineId, by) => {
        const at = lines.findIndex((l) => l.id === lineId);
        void moveLine(lineId, by).then((result) => {
          report(result);
          if (result.success) setAnnounce(t("Moved {label} to place {n} of {count}.", { label: lineName(t, labels[at]), n: String(at + by + 1), count: String(lines.length) }));
        });
      },
    }),
    [clipsById, lines, labels, t],
  );

  const closePicker = useCallback(() => setPicker(null), []);
  const pickSpan = (span: ClipSpan) => {
    if (!picker) return;
    void chooseSpeech(picker.lineId, span).then(report);
    setPicker(null);
  };
  const pickClip = (mediaId: string) => {
    if (!picker) return;
    void assignClip(picker.lineId, mediaId, picker.slot).then(report);
    setPicker(null);
  };

  const makeCut = () => {
    stopTidy();
    navigate("cut", { projectId: project.id });
  };
  const source = state?.plan.source;
  const sourceBadge = source === "pasted" ? t("From your paste") : source === "drafted-from-clips" ? t("Cobble's draft") : t("Your script");
  const talkingReady = clips.some((c) => c.kind === "talking" && (c.words?.length ?? 0) > 0);
  const agentConnected = bridge.agents.length > 0 || claudeReady;

  // No plan (or an empty one, as New video leaves with "No plan"): Cobble drafts one from the clips by itself,
  // once, when transcription is done. The button stays for a draft that failed or is wanted again.
  const noLines = !state || state.plan.lines.length === 0;
  const drafted = useRef(false);
  const draftNow = () => void draftFromClips().then((result) => { if (result.success) freshDrafts.add(project.id); report(result); setDraftedAt(Date.now()); });
  useEffect(() => {
    if (!noLines || !talkingReady || waiting > 0 || drafted.current) return;
    drafted.current = true;
    draftNow();
  }, [noLines, talkingReady, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  // Then the person's own Claude puts it in order, once, without being asked. Leaving the screen lets it finish.
  // Opening the video pairs again, which takes a moment.
  const paired = bridge.status === "paired" && bridge.checked && !bridge.outdated;
  const [draftedAt, setDraftedAt] = useState(0);
  const drafts = source === "drafted-from-clips" && lines.length > 1;
  useEffect(() => {
    if (!drafts || !claudeReady || !paired || waiting > 0 || !freshDrafts.has(project.id)) return;
    if (tidyDraft()) freshDrafts.delete(project.id);
  }, [drafts, draftedAt, claudeReady, paired, waiting, project.id]);

  const improveDraft = () => {
    if (!tidyDraft()) setMessage(canTidy() ? t("There's nothing to put in order yet.") : t("I'm asleep. Connect Claude, then try again."));
  };

  return (
    <div data-testid="plan-screen" className="flex h-full w-full flex-col bg-bg text-fg">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <h1 className="min-w-0 truncate text-[18px] font-semibold" data-testid="plan-project-name">{project.name}</h1>
        {state && <span data-testid="plan-source" className="sr-only">{sourceBadge}</span>}
        <button type="button" aria-label={t("Change style")} title={t("Style: {style}", { style: styleName ?? t("none") })} className="ml-auto grid h-[44px] w-[44px] place-items-center rounded-[8px] text-fg-2 hover:bg-hover hover:text-fg" onClick={() => window.dispatchEvent(new Event("cobble:style"))}><Palette size={18} aria-hidden /></button>
      </header>
      <PathBar current="check-plan" />
      <TourMark mark="plan" />

      <p className="sr-only" role="status" data-testid="plan-announce">{announce}</p>
      {message && (
        <p role="status" data-testid="plan-message" className="border-b border-border px-4 py-2 text-[13px]">
          {message}{" "}
          <button type="button" className="min-h-[44px] min-w-[44px] text-fg-2 underline" onClick={() => setMessage(null)}>{t("Dismiss")}</button>
        </p>
      )}

      {noLines ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Cobble size={160} place="check-plan" here={{ working: waiting > 0 }} />
          <h2 className="text-[18px] font-semibold">{talkingReady && waiting === 0 ? t("No plan yet. I can draft one.") : t("I'll draft a plan when I've heard your clips.")}</h2>
          <button type="button" data-testid="plan-draft" disabled={!talkingReady} data-quiet={waiting > 0 || undefined} className={`min-h-[44px] rounded-[8px] px-4 text-[14px] font-semibold disabled:opacity-50 ${waiting > 0 ? "border border-border hover:bg-hover" : "bg-brand-accent text-brand-on-accent"}`} onClick={draftNow}>
            {waiting > 0 ? t("Draft it now") : t("Draft it")}
          </button>
          <button type="button" data-testid="plan-paste" className="min-h-[44px] px-4 text-[14px] text-fg-2 underline" onClick={() => goAddClips(project.id)}>{t("I have a script")}</button>
        </main>
      ) : (
        <div className="flex min-h-0 flex-1">
          <main className="min-w-0 flex-1 overflow-y-auto">
            {tidying === "working" && (
              <p role="status" data-testid="plan-tidying" className="flex min-h-[44px] items-center gap-3 border-b border-border px-4 py-2 text-[13px] text-fg-2">
                <span>{t("Putting what you said in a good order…")}</span>
                <button type="button" className="min-h-[44px] underline hover:text-fg" onClick={stopTidy}>{t("Stop")}</button>
              </p>
            )}
            {tidying === "done" && (
              <p role="status" data-testid="plan-tidied" className="flex min-h-[44px] items-center gap-3 border-b border-border px-4 py-2 text-[13px]">
                <span data-own>{tidy.said}</span>
                <button type="button" data-testid="plan-tidy-undo" className="min-h-[44px] shrink-0 text-fg-2 underline hover:text-fg" onClick={() => void restoreDraft()}>{t("Back to the first draft")}</button>
              </p>
            )}
            {taken !== null && (
              <p role="status" data-testid="plan-taken" className="flex min-h-[44px] items-center gap-3 border-b border-border px-4 py-2 text-[13px]">
                <span className="min-w-0 truncate">{t("Took out “{line}”", { line: taken })}</span>
                <button type="button" data-testid="plan-taken-undo" className="min-h-[44px] shrink-0 text-fg-2 underline hover:text-fg" onClick={() => { setTaken(null); void useProjectStore.getState().undo(); }}>{t("Undo")}</button>
              </p>
            )}
            {source === "drafted-from-clips" && agentConnected && tidying !== "working" && (
              <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-[13px] text-fg-2">
                <button type="button" data-testid="plan-improve" className="flex min-h-[44px] items-center gap-1 text-accent" onClick={improveDraft}>
                  <Sparkles size={14} aria-hidden />
                  {t("Improve the draft")}
                </button>
              </div>
            )}
            <ol data-testid="plan-table" aria-label={t("Plan lines")}>
              {lines.map((line, i) => (
                <PlanRow key={line.id} line={line} label={labels[i]} match={matchOf.get(line.id)} clips={clipsById} actions={actions} index={i} count={lines.length} />
              ))}
            </ol>
          </main>

          {(unused.length > 0 || missingLines.length > 0) && <aside className="w-[300px] shrink-0 overflow-y-auto border-l border-border p-3" aria-label={t("Clips and lines left over")}>
            {unused.length > 0 && <h2 className="mb-2 text-[14px] font-semibold">{t("Unused clips")}</h2>}
            {unused.length > 0 && (
              <ul data-testid="plan-unused" className="mb-4 flex flex-col gap-2">
                {unused.map((id) => {
                  const clip = clipsById.get(id);
                  if (!clip) return null;
                  return (
                    <li
                      key={id}
                      data-testid="plan-unused-clip"
                      data-media-id={id}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData(CLIP_DRAG, id);
                        event.dataTransfer.effectAllowed = "copy";
                      }}
                      className="flex min-h-[44px] cursor-grab items-center gap-2 rounded-[8px] border border-border p-1"
                    >
                      <ClipThumb media={clip.media} kind={clip.kind} span={{ sourceIn: 0, sourceOut: Math.min(4, clip.media.metadata.duration ?? 4) }} whole small />
                      <span className="min-w-0 flex-1">
                        <span data-own className="block truncate text-[13px]">{clip.media.name}</span>
                        <span className="block text-[13px] text-fg-2">{KIND_WORD(t, clip.kind)}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {missingLines.length > 0 && (
              <>
                <h2 className="mb-2 text-[14px] font-semibold">{t("No clip yet")}</h2>
                <ul data-testid="plan-missing-lines" className="flex flex-col gap-2">
                  {missingLines.map((line) => {
                    const label = labels[lines.indexOf(line)];
                    return (
                      <li key={line.id} className="rounded-[8px] border border-border p-2">
                        <p className="mb-1 text-[13px]"><span className="font-semibold">{label}</span> <span data-own>{line.text}</span></p>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className="min-h-[44px] rounded-[6px] border border-border px-3 text-[13px] hover:bg-hover" onClick={() => setPicker({ lineId: line.id, label, slot: "speech", candidates: matchOf.get(line.id)?.candidates ?? [] })}>{t("Add a clip")}</button>
                          <button type="button" className="min-h-[44px] rounded-[6px] border border-border px-3 text-[13px] hover:bg-hover" onClick={() => actions.drop(line.id)}>{t("Drop the line")}</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </aside>}
        </div>
      )}

      {state && (
        <footer className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
          <span className="-my-3 self-end"><Cobble size={56} place="check-plan" here={{ asking: waiting === 0 && counts.needsYou + counts.missing > 0, working: waiting > 0 || tidying === "working" }} /></span>
          <span data-testid="plan-counts" data-transcribing={waiting > 0 || undefined} data-matched={counts.matched} data-needs={counts.needsYou} data-missing={counts.missing} className="text-[14px]">
            {waiting > 0 && counts.matched === 0
              ? t("Listening… {done} of {total}", { done: transcribing.done, total: transcribing.total })
              : counts.needsYou + counts.missing === 0 ? t("Every line has a clip.")
              : [counts.needsYou > 0 ? counts.needsYou === 1 ? t("Pick a clip for 1 line") : t("Pick a clip for {count} lines", { count: counts.needsYou }) : "", counts.missing > 0 ? t("{count} without a clip", { count: counts.missing }) : ""].filter(Boolean).join(" · ")}
          </span>
          <span className="ml-auto text-[13px] text-fg-2" data-testid="plan-cut-note">
            {noLines ? "" : withSpeech === 0
              ? t("One line needs a clip first.")
              : waiting > 0
                ? t("Still listening to {count}.", { count: waiting })
                : tidying === "working" ? t("Better in a moment, when the lines are in order.") : ""}
          </span>
          {waiting > 0 ? (
            <button type="button" data-testid="plan-make-cut" disabled={withSpeech === 0} className="min-h-[44px] rounded-[8px] bg-brand-accent px-4 text-[14px] font-semibold text-brand-on-accent disabled:opacity-50" onClick={makeCut}>
              {t("Make it with what's ready")}
            </button>
          ) : (
            <button type="button" data-testid="plan-make-cut" data-quiet={tidying === "working" || undefined} disabled={withSpeech === 0} className={`min-h-[44px] rounded-[8px] px-4 text-[14px] font-semibold disabled:opacity-50 ${tidying === "working" ? "border border-border hover:bg-hover" : "bg-brand-accent text-brand-on-accent"}`} onClick={makeCut}>
              {tidying === "working" ? t("Make it now") : t("Make the cut")}
            </button>
          )}
        </footer>
      )}

      {picker && <ClipPicker target={picker} clips={clips} onSpan={pickSpan} onClip={pickClip} onClose={closePicker} />}
      <Suspense fallback={null}>
        <StyleHost />
      </Suspense>
    </div>
  );
};
