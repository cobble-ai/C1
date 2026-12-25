/** One row of the plan table: handle, label, text, layout, the clip, and the picture slot when the layout needs one. */
import React, { useEffect, useState } from "react";
import { GripVertical, Trash2 } from "lucide-react";
import { needsPicture, type ClipSpan, type LineMatch, type PlanLine } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import type { ClipState } from "../../../video-plan/plan-matching";
import { ClipThumb, seconds } from "./ClipThumb";
import { LayoutSelect } from "./LayoutSelect";
import type { PickerTarget } from "./ClipPicker";

export const LINE_DRAG = "application/x-cobble-plan-line";
export const CLIP_DRAG = "application/x-cobble-clip";

export interface RowActions {
  editText: (lineId: string, text: string) => void;
  setLayout: (lineId: string, layout: PlanLine["layout"]) => void;
  choose: (lineId: string, span: ClipSpan) => void;
  drop: (lineId: string) => void;
  openPicker: (target: PickerTarget) => void;
  dropClip: (lineId: string, mediaId: string, slot: "speech" | "picture") => void;
  dropLineBefore: (dragged: string, before: string) => void;
  move: (lineId: string, by: -1 | 1) => void;
}

const length = (span: ClipSpan) => `${(span.sourceOut - span.sourceIn).toFixed(1)} s`;

const LineText: React.FC<{ line: PlanLine; label: string; onCommit: (text: string) => void; onEmpty: () => void }> = ({ line, label, onCommit, onEmpty }) => {
  const t = useT();
  const [draft, setDraft] = useState(line.text);
  useEffect(() => setDraft(line.text), [line.text]);
  const commit = () => {
    const next = draft.trim();
    // Clearing a line and leaving it is how people take one out (prompt 29).
    if (!next && line.text.trim()) onEmpty();
    else if (next && next !== line.text) onCommit(next);
    else setDraft(line.text);
  };
  return (
    <textarea
      aria-label={t("Words for {line}", { line: label })}
      data-testid="plan-text"
      rows={2}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          setDraft(line.text);
          event.currentTarget.blur();
        }
      }}
      className="min-h-[44px] w-full resize-none rounded-[6px] border border-transparent bg-transparent px-2 py-1 text-[14px] leading-snug text-fg hover:border-border focus:border-accent focus:outline-none"
    />
  );
};

/** Accepts a dragged unused clip. */
function clipDropProps(onDropClip: (mediaId: string) => void) {
  return {
    onDragOver: (event: React.DragEvent) => {
      if (event.dataTransfer.types.includes(CLIP_DRAG)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }
    },
    onDrop: (event: React.DragEvent) => {
      const mediaId = event.dataTransfer.getData(CLIP_DRAG);
      if (!mediaId) return;
      event.preventDefault();
      event.stopPropagation();
      onDropClip(mediaId);
    },
  };
}

const SpanButton: React.FC<{ clip: ClipState | undefined; span: ClipSpan; onClick: () => void; outlined?: boolean; testId: string; tail?: React.ReactNode; note?: React.ReactNode; ariaLabel: string }> = ({ clip, span, onClick, outlined, testId, tail, note, ariaLabel }) => (
  <button
    type="button"
    data-testid={testId}
    aria-label={ariaLabel}
    onClick={onClick}
    className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-[8px] border px-2 py-1 text-left hover:bg-hover ${outlined ? "border-accent" : "border-border"}`}
  >
    {clip ? <ClipThumb media={clip.media} kind={clip.kind} span={span} small /> : null}
    <span className="min-w-0 flex-1">
      <span data-own className="block truncate text-[13px] text-fg">{clip?.media.name ?? "?"}</span>
      {/* Brand v2: the plan's timecodes in Geist Mono, in the accent. */}
      <span className="block font-mono text-[13px] text-fg-2">
        {seconds(span.sourceIn)} · {length(span)}
      </span>
      {note && <span className="block text-[13px] font-medium text-fg">{note}</span>}
    </span>
    {tail}
  </button>
);

const STATUS_CLASS: Record<string, string> = {
  matched: "text-accent",
  choose: "text-amber-300",
  missing: "text-red-300",
};

export const PlanRow: React.FC<{
  line: PlanLine;
  label: string;
  match: LineMatch | undefined;
  clips: ReadonlyMap<string, ClipState>;
  actions: RowActions;
  index: number;
  count: number;
}> = ({ line, label, match, clips, actions, index, count }) => {
  const t = useT();
  const [over, setOver] = useState(false);
  const status = match?.status ?? "missing";
  const statusWord = status === "matched" ? t("Matched") : status === "choose" ? t("Pick one") : t("No clip says this");
  const speech = match?.speech;
  const picture = needsPicture(line.layout);

  const speechCell = (() => {
    if (status === "choose" && match) {
      const [first, second] = match.candidates;
      return (
        <div data-testid="plan-choose" className="flex min-w-0 flex-col gap-1">
          <span className={`text-[13px] font-medium ${STATUS_CLASS.choose}`}>{statusWord}</span>
          <div className="flex min-w-0 flex-wrap gap-2">
            {[first, second].filter(Boolean).map((span, i) => (
              <SpanButton
                key={`${span.mediaId}-${span.sourceIn}`}
                clip={clips.get(span.mediaId)}
                span={span}
                outlined={i === 0}
                testId="plan-choice"
                ariaLabel={i === 0 ? t("Use Cobble's pick for {line}", { line: label }) : t("Use the other clip for {line}", { line: label })}
                onClick={() => actions.choose(line.id, span)}
                note={i === 0 ? t("Cobble's pick") : undefined}
              />
            ))}
          </div>
          <button type="button" className="min-h-[44px] self-start px-1 text-[13px] text-fg-2 underline hover:text-fg" onClick={() => actions.openPicker({ lineId: line.id, label, slot: "speech", candidates: match.candidates })}>
            {t("Another clip")}
          </button>
        </div>
      );
    }
    if (status === "missing" || !speech) {
      return (
        <div data-testid="plan-missing" className="flex min-w-0 flex-col gap-1">
          <span className={`text-[13px] font-medium ${STATUS_CLASS.missing}`}>{statusWord}</span>
          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid="plan-add-clip" className="min-h-[44px] rounded-[6px] border border-border px-3 text-[13px] hover:bg-hover" onClick={() => actions.openPicker({ lineId: line.id, label, slot: "speech", candidates: match?.candidates ?? [] })}>
              {t("Add a clip")}
            </button>
            <button type="button" data-testid="plan-drop-line" className="min-h-[44px] rounded-[6px] border border-border px-3 text-[13px] hover:bg-hover" onClick={() => actions.drop(line.id)}>
              {t("Drop the line")}
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <span className="sr-only">
          {statusWord}
          {match?.chosenBy === "person" ? ` · ${t("your choice")}` : ""}
        </span>
        <SpanButton
          clip={clips.get(speech.mediaId)}
          span={speech}
          testId="plan-clip"
          ariaLabel={t("Change the clip for {line}", { line: label })}
          onClick={() => actions.openPicker({ lineId: line.id, label, slot: "speech", candidates: match?.candidates ?? [] })}
        />
      </div>
    );
  })();

  const pictureCell = picture ? (
    <div data-testid="plan-picture" data-status={match?.pictureStatus ?? "needs-pick"} className="mt-2 flex min-w-0 items-center gap-2 rounded-[8px] border border-dashed border-border p-1" {...clipDropProps((mediaId) => actions.dropClip(line.id, mediaId, "picture"))}>
      <span className="sr-only">{line.layout === "broll-over-voice" ? t("B-roll") : t("Screen")}</span>
      {match?.picture ? (
        <SpanButton
          clip={clips.get(match.picture.mediaId)}
          span={match.picture}
          testId="plan-picture-clip"
          ariaLabel={t("Change the picture for {line}", { line: label })}
          onClick={() => actions.openPicker({ lineId: line.id, label, slot: "picture", candidates: [] })}
          tail={<span className="sr-only">{match.pictureStatus === "suggested" ? t("suggested") : match.pictureChosenBy === "person" ? t("your choice") : t("Matched")}</span>}
        />
      ) : (
        <button type="button" data-testid="plan-picture-pick" className="min-h-[44px] flex-1 rounded-[6px] px-2 text-left text-[13px] text-amber-300 hover:bg-hover" onClick={() => actions.openPicker({ lineId: line.id, label, slot: "picture", candidates: [] })}>
          {t("Pick the picture")}
        </button>
      )}
    </div>
  ) : null;

  return (
    <li
      data-testid="plan-row"
      data-line-id={line.id}
      data-status={status}
      className={`grid grid-cols-[44px_48px_minmax(0,1fr)_44px_minmax(0,1fr)_44px] items-start gap-2 border-b border-border px-2 py-2 ${over ? "bg-accent-soft" : ""}`}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(LINE_DRAG)) {
          event.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        const dragged = event.dataTransfer.getData(LINE_DRAG);
        if (dragged && dragged !== line.id) {
          event.preventDefault();
          actions.dropLineBefore(dragged, line.id);
        }
      }}
    >
      <button
        type="button"
        draggable
        data-testid="plan-handle"
        aria-label={t("Move {line}. Use the arrow keys to move it up or down.", { line: label })}
        className="grid h-11 w-11 cursor-grab place-items-center rounded-[6px] text-fg-2 hover:bg-hover hover:text-fg"
        onDragStart={(event) => {
          event.dataTransfer.setData(LINE_DRAG, line.id);
          event.dataTransfer.effectAllowed = "move";
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" && index > 0) {
            event.preventDefault();
            actions.move(line.id, -1);
          } else if (event.key === "ArrowDown" && index < count - 1) {
            event.preventDefault();
            actions.move(line.id, 1);
          }
        }}
      >
        <GripVertical size={16} aria-hidden />
      </button>
      <span data-testid="plan-label" className="pt-3 text-[13px] font-semibold text-fg">{label}</span>
      <LineText line={line} label={label} onCommit={(text) => actions.editText(line.id, text)} onEmpty={() => actions.drop(line.id)} />
      <LayoutSelect value={line.layout} suggested={line.layoutSuggested} label={t("Layout for {line}", { line: label })} onChange={(layout) => actions.setLayout(line.id, layout)} />
      <div className="min-w-0" data-testid="plan-clip-cell" {...clipDropProps((mediaId) => actions.dropClip(line.id, mediaId, "speech"))}>
        {speechCell}
        {pictureCell}
      </div>
      <button type="button" data-testid="plan-remove-line" aria-label={t("Leave out {line}", { line: label })} title={t("Leave out {line}", { line: label })}
        className="grid h-11 w-11 place-items-center rounded-[6px] text-fg-2 hover:bg-hover hover:text-fg" onClick={() => actions.drop(line.id)}>
        <Trash2 size={16} aria-hidden />
      </button>
    </li>
  );
};
