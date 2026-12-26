import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CodeOverlay } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { Sparkles, TriangleAlert, X } from "lucide-react";
import { useUIStore } from "../../../stores/ui-store";
import { overlayErrors, subscribeOverlayErrors } from "../../../agent-bridge/overlay-renderer";
import { useT } from "@openreel/i18n/react";
import { runControl } from "../cobble/edit";
import { overlayName } from "../cobble/CobbleOverlayInspector";

interface Props {
  overlay: CodeOverlay;
  pixelsPerSecond: number;
  frameRate: number;
}

function commit(overlays: CodeOverlay[]): void {
  void useProjectStore.getState().executeAction({
    type: "codeOverlay/setAll",
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    params: { overlays },
  } as never);
}

function retime(id: string, start: number, duration: number): void {
  const overlays = (useProjectStore.getState().project.codeOverlays ?? []).map((item) =>
    item.id === id ? { ...item, start, duration } : item,
  );
  commit(overlays);
}

/**
 * A code overlay on the timeline: drag to move, drag an edge to trim, the
 * cross to delete. The code stays hidden; a broken overlay shows its error.
 */
export const CodeOverlayTimelineItem: React.FC<Props> = ({ overlay, pixelsPerSecond, frameRate }) => {
  const t = useT();
  const [gesture, setGesture] = useState<"move" | "left" | "right" | null>(null);
  const origin = useRef({ x: 0, start: 0, duration: 0 });
  const project = useProjectStore((state) => state.project);
  const error = useSyncExternalStore(subscribeOverlayErrors, () => overlayErrors(project).get(overlay.id) ?? "");
  const label = overlay.made?.by === "template" ? t(overlay.made.name) : overlayName(overlay);
  const selected = useUIStore((state) => state.selectedItems.some((item) => item.type === "motion-instance" && item.id === overlay.id));

  const begin = (event: React.MouseEvent, kind: "move" | "left" | "right") => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    origin.current = { x: event.clientX, start: overlay.start, duration: overlay.duration };
    useProjectStore.getState().beginHistoryGroup(kind === "move" ? "Move motion overlay" : "Trim motion overlay");
    setGesture(kind);
  };

  useEffect(() => {
    if (!gesture) return;
    const step = 1 / Math.max(1, frameRate);
    const snap = (value: number) => Math.round(value / step) * step;
    const move = (event: MouseEvent) => {
      const delta = snap((event.clientX - origin.current.x) / pixelsPerSecond);
      const { start, duration } = origin.current;
      if (gesture === "move") retime(overlay.id, Math.max(0, start + delta), duration);
      else if (gesture === "left") {
        const next = Math.min(start + duration - step, Math.max(0, start + delta));
        retime(overlay.id, next, start + duration - next);
      } else retime(overlay.id, start, Math.max(step, duration + delta));
    };
    const up = () => {
      setGesture(null);
      useProjectStore.getState().endHistoryGroup();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [frameRate, gesture, overlay.id, pixelsPerSecond]);

  return (
    <div
      data-testid="code-overlay-timeline-item"
      data-timeline-item-id={overlay.id}
      title={error ? `This overlay failed: ${error}` : label}
      aria-label={overlay.made ? `${label}, ${t("made clip")}${error ? ", failed" : ""}` : `${label}, motion overlay${error ? ", failed" : ""}`}
      data-made={overlay.made ? "" : undefined}
      aria-pressed={selected}
      className={`cb-lane-chip absolute top-1 z-20 flex h-6 min-w-[12px] items-center overflow-hidden border text-ui-xs ${
        error ? "border-red-300/70 bg-red-600/80 text-white" : selected ? "border-accent bg-sky-600 text-bg ring-1 ring-accent" : "border-sky-300/70 bg-sky-600 text-bg"
      } ${gesture === "move" ? "cursor-grabbing" : "cursor-grab"}`}
      style={{ left: overlay.start * pixelsPerSecond, width: Math.max(12, overlay.duration * pixelsPerSecond) }}
      onMouseDown={(event) => begin(event, "move")}
      onClick={(event) => { event.stopPropagation(); useUIStore.getState().select({ type: "motion-instance", id: overlay.id }); }}
    >
      <span data-timeline-trim="left" className="h-full w-1.5 shrink-0 cursor-ew-resize bg-white/20 hover:bg-white/50" onMouseDown={(event) => begin(event, "left")} />
      <span className="flex min-w-0 items-center gap-1 px-1">{error ? <TriangleAlert className="size-3 shrink-0" aria-hidden /> : <Sparkles className="size-3 shrink-0" aria-hidden />}{overlay.made ? <span className="cb-made-mark">{t("Made")}</span> : null}<span className="truncate">{error ? `${label}: ${error}` : label}</span></span>
      <button
        type="button"
        aria-label={`Delete ${label}`}
        className="ml-auto flex h-full items-center px-1 opacity-80 hover:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          // A made clip can stand for a plan line, so it is taken off there too.
          if (overlay.made) { void runControl("edit_made_clip", { id: overlay.id, byHand: true, remove: true }, t("Could not remove it.")); return; }
          commit((useProjectStore.getState().project.codeOverlays ?? []).filter((item) => item.id !== overlay.id));
        }}
      >
        <X className="size-3" aria-hidden />
      </button>
      <span data-timeline-trim="right" className="h-full w-1.5 shrink-0 cursor-ew-resize bg-white/20 hover:bg-white/50" onMouseDown={(event) => begin(event, "right")} />
    </div>
  );
};
