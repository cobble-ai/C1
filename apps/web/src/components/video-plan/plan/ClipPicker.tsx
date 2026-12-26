/** Picks a clip for a line: the attempts Cobble found first, then every clip. */
import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { ClipSpan } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import type { ClipState } from "../../../video-plan/plan-matching";
import { ClipThumb, seconds } from "./ClipThumb";

export interface PickerTarget {
  readonly lineId: string;
  readonly label: string;
  readonly slot: "speech" | "picture";
  readonly candidates: readonly ClipSpan[];
}

export const ClipPicker: React.FC<{
  target: PickerTarget;
  clips: readonly ClipState[];
  onSpan: (span: ClipSpan) => void;
  onClip: (mediaId: string) => void;
  onClose: () => void;
}> = ({ target, clips, onSpan, onClip, onClose }) => {
  const t = useT();
  const dialog = useRef<HTMLDivElement>(null);
  // The caller may pass a new function on every render; the dialog's keyboard handling is set up once.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // The button that opened the picker gets the focus back when it closes.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.querySelector<HTMLElement>("button[data-pick]")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close.current();
        return;
      }
      // Tab stays inside the dialog: it is modal, so the page behind it must not take the focus.
      if (event.key !== "Tab" || !dialog.current) return;
      const stops = [...dialog.current.querySelectorAll<HTMLElement>("button:not(:disabled)")];
      if (!stops.length) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      if (!dialog.current.contains(at)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && at === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && at === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  const byId = new Map(clips.map((c) => [c.media.id, c]));
  const kinds = target.slot === "picture" ? ["screen", "broll"] : ["talking", null];
  const every = clips.filter((c) => kinds.includes(c.kind));
  const others = clips.filter((c) => !kinds.includes(c.kind));
  const row = "flex min-h-[44px] w-full items-center gap-3 rounded-[8px] px-2 py-1 text-left hover:bg-hover focus:bg-hover focus:outline-none";
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={t("Choose a clip for {line}", { line: target.label })} data-testid="clip-picker" className="w-full max-w-[560px] rounded-[10px] border border-border bg-bg-1 p-4 text-fg shadow-xl">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-[16px] font-semibold">{target.slot === "picture" ? t("Choose the picture for {line}", { line: target.label }) : t("Choose a clip for {line}", { line: target.label })}</h2>
          <button type="button" aria-label={t("Close")} className="grid h-11 w-11 place-items-center rounded-[6px] text-fg-2 hover:text-fg" onClick={onClose}><X size={16} aria-hidden /></button>
        </div>
        {target.slot === "speech" && target.candidates.length > 0 && (
          <section className="mb-3" aria-label={t("Where this line is said")}>
            <h3 className="mb-1 text-[13px] font-medium text-fg-2">{t("Where this line is said")}</h3>
            {target.candidates.map((span, i) => {
              const clip = byId.get(span.mediaId);
              if (!clip) return null;
              return (
                <button key={`${span.mediaId}-${span.sourceIn}`} type="button" data-pick data-testid="picker-candidate" className={row} onClick={() => onSpan(span)}>
                  <ClipThumb media={clip.media} kind={clip.kind} span={span} small />
                  <span className="min-w-0 flex-1 truncate text-[13px]">{clip.media.name}</span>
                  <span className="text-[13px] text-fg-2">{seconds(span.sourceIn)}–{seconds(span.sourceOut)}</span>
                  {i === 0 && <span className="text-[13px] text-accent">{t("Cobble's pick")}</span>}
                </button>
              );
            })}
          </section>
        )}
        <section aria-label={t("Every clip")}>
          <h3 className="mb-1 text-[13px] font-medium text-fg-2">{t("Every clip")}</h3>
          {[...every, ...others].map((clip) => (
            <button key={clip.media.id} type="button" data-pick data-testid="picker-clip" className={row} onClick={() => onClip(clip.media.id)}>
              <ClipThumb media={clip.media} kind={clip.kind} span={{ sourceIn: 0, sourceOut: Math.min(4, clip.media.metadata.duration ?? 4) }} whole small />
              <span className="min-w-0 flex-1 truncate text-[13px]">{clip.media.name}</span>
              <span className="text-[13px] text-fg-2">{seconds(clip.media.metadata.duration ?? 0)}</span>
            </button>
          ))}
          {clips.length === 0 && <p className="text-[13px] text-fg-2">{t("This video has no clips yet. Add footage in the editor.")}</p>}
        </section>
      </div>
    </div>,
    document.body,
  );
};
