import type { ReactElement } from "react";
import type { LayoutId } from "@openreel/core";

/** A 20 × 14 picture of what a layout shows: the frame, the speaker's face, the screen or B-roll. Decorative. */
export function LayoutIcon({ layout }: { layout: LayoutId }) {
  const frame = <rect x="0.75" y="0.75" width="18.5" height="12.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" />;
  let inner: ReactElement;
  switch (layout) {
    case "face-close":
      inner = <circle cx="10" cy="7" r="4" fill="currentColor" />;
      break;
    case "face-full":
      inner = <><circle cx="10" cy="5" r="2" fill="currentColor" /><path d="M5.5 13 C5.5 9.5 14.5 9.5 14.5 13 Z" fill="currentColor" /></>;
      break;
    case "face-top-screen-bottom":
      inner = <><circle cx="10" cy="4" r="2" fill="currentColor" /><rect x="3.5" y="8" width="13" height="3.5" rx="0.8" fill="none" stroke="currentColor" strokeWidth="1.1" /></>;
      break;
    case "screen-only":
      inner = <><rect x="3.5" y="3" width="13" height="8" rx="0.8" fill="none" stroke="currentColor" strokeWidth="1.1" /><path d="M5.5 5.5 H11 M5.5 7.5 H14" stroke="currentColor" strokeWidth="1" /></>;
      break;
    case "broll-over-voice":
      inner = <path d="M8 4.5 L13 7 L8 9.5 Z" fill="currentColor" />;
      break;
    default:
      inner = <path d="M4 7 H16" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 2" />;
  }
  return (
    <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden focusable="false" data-layout-icon={layout}>
      {frame}
      {inner}
    </svg>
  );
}
