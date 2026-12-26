/** A made clip drawn small and played on its own clock (prompt 27): the chat's preview and the plan's animatic. */
import { useEffect, useRef, useState } from "react";
import type { CodeOverlay } from "@openreel/core";
import { madeSetup } from "../../agent-bridge/made-fonts";
import { renderInSandbox } from "../../agent-bridge/overlay-sandbox";

const FPS = 12;

export const stillPreferred = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** The frames of its first `seconds`, small; null while they are drawn, empty when it does not draw. */
export function useSmallFrames(overlay: CodeOverlay | undefined, frame: { width: number; height: number }, seconds: number): ImageBitmap[] | null {
  const [frames, setFrames] = useState<ImageBitmap[] | null>(null);
  const key = overlay ? JSON.stringify([overlay.code, overlay.params, overlay.duration, frame.width, frame.height, seconds]) : "";
  useEffect(() => {
    if (!overlay) { setFrames(null); return; }
    let live = true;
    let made: ImageBitmap[] = [];
    const drop = () => { for (const bitmap of new Set(made)) bitmap.close(); };
    setFrames(null);
    void (async () => {
      const size = { width: 320, height: Math.max(2, Math.round((320 * frame.height) / frame.width)) };
      const times = Array.from({ length: Math.max(1, Math.min(180, Math.ceil(seconds * FPS))) }, (_, i) => i / FPS);
      const drawn = await renderInSandbox({ code: overlay.code, params: overlay.params ?? {}, size, times, seed: `${overlay.id}|${overlay.code}`, ...(await madeSetup(overlay, FPS)) }).catch(() => []);
      made = drawn.flatMap((item) => ("bitmap" in item ? [item.bitmap] : []));
      if (live) setFrames(made);
      else drop();
    })();
    return () => { live = false; drop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return frames;
}

/** Those frames at a moment. */
export function SmallFrame({ frames, at, frame, label, ground }: { frames: ImageBitmap[]; at: number; frame: { width: number; height: number }; label: string; ground?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const height = Math.max(2, Math.round((320 * frame.height) / frame.width));
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    const bitmap = frames[Math.min(frames.length - 1, Math.max(0, Math.floor(at * FPS)))];
    if (!context) return;
    context.clearRect(0, 0, 320, height);
    if (ground) { context.fillStyle = ground; context.fillRect(0, 0, 320, height); }
    // A frame set being replaced is closed first; drawing it would throw.
    if (bitmap?.width) context.drawImage(bitmap, 0, 0, 320, height);
  }, [frames, at, height, ground]);
  return <canvas ref={canvas} width={320} height={height} role="img" aria-label={label} />;
}
