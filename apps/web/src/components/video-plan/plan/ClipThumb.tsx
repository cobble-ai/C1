/** A clip's thumbnail. Hovering (or focusing) it plays the span with sound; leaving stops it. */
import React, { useEffect, useRef } from "react";
import { Film, MonitorPlay, Mic } from "lucide-react";
import type { ClipKind, ClipSpan, MediaItem } from "@openreel/core";

const urls = new Map<string, string>();

async function urlOf(media: MediaItem): Promise<string | null> {
  const known = urls.get(media.id);
  if (known) return known;
  const blob = media.blob ?? (media.fileHandle ? await media.fileHandle.getFile().catch(() => null) : null);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urls.set(media.id, url);
  return url;
}

let playing: { el: HTMLVideoElement; stop: () => void } | null = null;

/** Plays [sourceIn, sourceOut) of the media with sound; returns a stop function. Only one plays at a time. */
export function playSpan(media: MediaItem, span: Pick<ClipSpan, "sourceIn" | "sourceOut">): () => void {
  playing?.stop();
  let cancelled = false;
  const el = document.createElement("video");
  el.preload = "auto";
  el.playsInline = true;
  const stop = () => {
    cancelled = true;
    el.pause();
    el.removeAttribute("src");
    el.load();
    if (playing?.el === el) playing = null;
  };
  playing = { el, stop };
  void urlOf(media).then((url) => {
    if (cancelled || !url) return;
    el.src = url;
    el.currentTime = span.sourceIn;
    el.ontimeupdate = () => {
      if (el.currentTime >= span.sourceOut) stop();
    };
    el.play().catch(() => {
      // Sound before any click may be refused; play it muted rather than not at all.
      el.muted = true;
      void el.play().catch(() => undefined);
    });
  });
  return stop;
}

const KindIcon: React.FC<{ kind: ClipKind | null }> = ({ kind }) =>
  kind === "screen" ? <MonitorPlay size={16} aria-hidden /> : kind === "broll" ? <Film size={16} aria-hidden /> : <Mic size={16} aria-hidden />;

export const ClipThumb: React.FC<{ media: MediaItem; kind: ClipKind | null; span?: Pick<ClipSpan, "sourceIn" | "sourceOut">; small?: boolean }> = ({ media, kind, span, small }) => {
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);
  const start = () => {
    if (!span || media.type === "image") return;
    stopRef.current?.();
    stopRef.current = playSpan(media, span);
  };
  const end = () => {
    stopRef.current?.();
    stopRef.current = null;
  };
  const size = small ? "h-9 w-16" : "h-12 w-20";
  return (
    <span
      className={`relative grid ${size} shrink-0 place-items-center overflow-hidden rounded-[6px] bg-bg-3 text-fg-2`}
      onMouseEnter={start}
      onMouseLeave={end}
      data-testid="clip-thumb"
    >
      {media.thumbnailUrl ? <img src={media.thumbnailUrl} alt="" className="h-full w-full object-cover" draggable={false} /> : <KindIcon kind={kind} />}
    </span>
  );
};

/** 0:03.4 */
export function seconds(value: number): string {
  const tenths = Math.max(0, Math.round(value * 10));
  const m = Math.floor(tenths / 600);
  const s = (tenths - m * 600) / 10;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
}
