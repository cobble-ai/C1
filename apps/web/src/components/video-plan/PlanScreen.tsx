/**
 * The Plan screen (#/project/<id>/plan): each line of the video plan with the clip that says it, the picture its
 * layout needs, and what is left over. Step 2 of 3: Clips and plan → Check the plan → The cut.
 */
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Sparkles } from "lucide-react";
import { lineLabels, matchCounts, needsPicture, unusedMedia, type ClipSpan, type LineMatch } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { useStyleStore } from "../../stores/style-store";
import { useSourceTranscripts } from "../../stores/source-transcript-store";
import { useRouter } from "../../hooks/use-router";
import { useVideoPlan } from "../../video-plan/plan-commands";
import { clipStates, startPlanMatching, type ClipState } from "../../video-plan/plan-matching";
import { assignClip, chooseSpeech, draftFromClips, dropLine, editLineText, moveLine, reorderLines, setLineLayout } from "../../video-plan/plan-choices";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { errorText, lineName } from "./cut/cut-words";
import { ClipPicker, type PickerTarget } from "./plan/ClipPicker";
import { ClipThumb } from "./plan/ClipThumb";
import { CLIP_DRAG, PlanRow, type RowActions } from "./plan/PlanRow";
import "./plan/plan.css";

const StyleHost = lazy(() => import("../editor/StyleView").then((m) => ({ default: m.StyleHost })));

const KIND_WORD = (t: (s: string) => string, kind: ClipState["kind"]) =>
  kind === "talking" ? t("Talking") : kind === "screen" ? t("Screen") : kind === "broll" ? t("B-roll") : t("Transcribing");

const StepPills: React.FC = () => {
  const t = useT();
  const steps = [t("Clips and plan"), t("Check the plan"), t("The cut")];
  return (
    <ol className="flex flex-wrap items-center gap-2" aria-label={t("Steps")}>
      {steps.map((step, i) => (
        <li key={step} aria-current={i === 1 ? "step" : undefined} className={`rounded-full border px-3 py-1 text-[12px] ${i === 1 ? "border-accent text-fg" : "border-border text-fg-2"}`}>
          {i + 1} {step}
        </li>
      ))}
    </ol>
  );
};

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
  const [announce, setAnnounce] = useState("");

  useEffect(() => startPlanMatching(), []);
  // Every clip with sound is transcribed without being asked (the editor's own queue), here too.
  useEffect(() => {
    void import("../../services/auto-transcribe").then((m) => m.startAutoTranscribe());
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
      drop: (lineId) => void dropLine(lineId).then(report),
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

  const makeCut = () => navigate("cut", { projectId: project.id });
  const source = state?.plan.source;
  const sourceBadge = source === "pasted" ? t("From your paste") : source === "drafted-from-clips" ? t("Cobble's draft") : t("Your script");
  const talkingReady = clips.some((c) => c.kind === "talking" && (c.words?.length ?? 0) > 0);
  const agentConnected = bridge.agents.length > 0;

  // No plan (or an empty one, as New video leaves with "No plan"): Cobble drafts one from the clips by itself,
  // once, when transcription is done. The button stays for a draft that failed or is wanted again.
  const noLines = !state || state.plan.lines.length === 0;
  const drafted = useRef(false);
  useEffect(() => {
    if (!noLines || !talkingReady || waiting > 0 || drafted.current) return;
    drafted.current = true;
    void draftFromClips().then(report);
  }, [noLines, talkingReady, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  const improveDraft = async () => {
    const { usePanel } = await import("../../agent-bridge/agent-panel");
    const sent = usePanel.getState().send(
      "Improve this video plan, which Cobble drafted from the clips: pick a better hook and end, and merge lines that are fragments of one sentence. Change it only through the plan tools, keep the line order otherwise, and keep the person's words.",
    );
    setMessage(sent ? t("Asked your agent to improve the draft.") : t("Your agent is not connected. Connect it in the editor, then try again."));
  };

  return (
    <div data-testid="plan-screen" className="flex h-full w-full flex-col bg-bg text-fg">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <h1 className="min-w-0 truncate text-[18px] font-semibold" data-testid="plan-project-name">{project.name}</h1>
        <StepPills />
        {state && (
          <span data-testid="plan-source" className="rounded-full bg-bg-2 px-3 py-1 text-[12px] text-fg-2">{sourceBadge}</span>
        )}
        <span className="ml-auto text-[13px] text-fg-2">
          {t("Style: {style}", { style: styleName ?? t("none") })} ·{" "}
          <button type="button" aria-label={t("Change style")} className="min-h-[44px] min-w-[44px] text-accent underline" onClick={() => window.dispatchEvent(new Event("cobble:style"))}>{t("Change")}</button>
        </span>
      </header>

      <p className="sr-only" role="status" data-testid="plan-announce">{announce}</p>
      {message && (
        <p role="status" data-testid="plan-message" className="border-b border-border px-4 py-2 text-[13px]">
          {message}{" "}
          <button type="button" className="min-h-[44px] min-w-[44px] text-fg-2 underline" onClick={() => setMessage(null)}>{t("Dismiss")}</button>
        </p>
      )}

      {noLines ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <h2 className="text-[18px] font-semibold">{t("This project has no plan yet")}</h2>
          <p className="max-w-[440px] text-[13px] text-fg-2">
            {talkingReady ? t("Cobble can draft one from what your clips say. You can change every line after.") : t("Cobble drafts a plan once your clips are transcribed.")}
          </p>
          <button type="button" data-testid="plan-draft" disabled={!talkingReady} className="min-h-[44px] rounded-[8px] bg-accent px-4 text-[14px] font-medium text-accent-fg disabled:opacity-50" onClick={() => void draftFromClips().then(report)}>
            {t("Draft a plan from my clips")}
          </button>
        </main>
      ) : (
        <div className="flex min-h-0 flex-1">
          <main className="min-w-0 flex-1 overflow-y-auto">
            {source === "drafted-from-clips" && agentConnected && (
              <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-[13px] text-fg-2">
                {t("Cobble drafted this plan from your clips.")}
                <button type="button" data-testid="plan-improve" className="flex min-h-[44px] items-center gap-1 text-accent" onClick={() => void improveDraft()}>
                  <Sparkles size={14} aria-hidden />
                  {t("Improve the draft")}
                </button>
              </div>
            )}
            <div className="grid grid-cols-[44px_48px_minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,1.4fr)] gap-2 border-b border-border px-2 py-2 text-[12px] font-medium text-fg-2" aria-hidden>
              <span />
              <span>{t("Line")}</span>
              <span>{t("Words")}</span>
              <span>{t("Layout")}</span>
              <span>{t("Clip")}</span>
            </div>
            <ol data-testid="plan-table" aria-label={t("Plan lines")}>
              {lines.map((line, i) => (
                <PlanRow key={line.id} line={line} label={labels[i]} match={matchOf.get(line.id)} clips={clipsById} actions={actions} index={i} count={lines.length} />
              ))}
            </ol>
          </main>

          <aside className="w-[300px] shrink-0 overflow-y-auto border-l border-border p-3" aria-label={t("Clips and lines left over")}>
            <h2 className="mb-2 text-[14px] font-semibold">{t("Unused clips")}</h2>
            {unused.length === 0 ? (
              <p className="mb-4 text-[13px] text-fg-2">{t("Every clip is used.")}</p>
            ) : (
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
                      <ClipThumb media={clip.media} kind={clip.kind} span={{ sourceIn: 0, sourceOut: Math.min(4, clip.media.metadata.duration ?? 4) }} small />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px]">{clip.media.name}</span>
                        <span className="block text-[11px] text-fg-2">{KIND_WORD(t, clip.kind)}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {missingLines.length > 0 && (
              <>
                <h2 className="mb-2 text-[14px] font-semibold">{t("Missing lines")}</h2>
                <ul data-testid="plan-missing-lines" className="flex flex-col gap-2">
                  {missingLines.map((line) => {
                    const label = labels[lines.indexOf(line)];
                    return (
                      <li key={line.id} className="rounded-[8px] border border-border p-2">
                        <p className="mb-1 text-[13px]"><span className="font-semibold">{label}</span> {line.text}</p>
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
          </aside>
        </div>
      )}

      {state && (
        <footer className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
          <span data-testid="plan-counts" className="text-[13px]">
            {t("{matched} matched · {needs} needs you · {missing} missing", { matched: counts.matched, needs: counts.needsYou, missing: counts.missing })}
          </span>
          <span className="ml-auto text-[12px] text-fg-2" data-testid="plan-cut-note">
            {withSpeech === 0
              ? t("The cut needs at least one line with a clip.")
              : waiting > 0
                ? t("Still transcribing {count} clips. Lines may still find their clips.", { count: waiting })
                : ""}
          </span>
          {waiting > 0 ? (
            <button type="button" data-testid="plan-make-cut" disabled={withSpeech === 0} className="min-h-[44px] rounded-[8px] bg-accent px-4 text-[14px] font-medium text-accent-fg disabled:opacity-50" onClick={makeCut}>
              {t("Make it with what's ready")}
            </button>
          ) : (
            <button type="button" data-testid="plan-make-cut" disabled={withSpeech === 0} className="min-h-[44px] rounded-[8px] bg-accent px-4 text-[14px] font-medium text-accent-fg disabled:opacity-50" onClick={makeCut}>
              {t("Make the cut")}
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
