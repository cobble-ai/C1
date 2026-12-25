/** The layout dropdown of a plan line, with a small drawing of each layout. */
import React from "react";
import { LAYOUT_IDS, type LayoutId } from "@openreel/core";
import { useT } from "@openreel/i18n/react";

type Translate = (source: string, vars?: Record<string, string | number>) => string;

export function layoutLabels(t: Translate): Record<LayoutId, string> {
  return {
    "face-close": t("Face, close-up"),
    "face-full": t("Face, full frame"),
    "face-top-screen-bottom": t("Face top, screen bottom"),
    "screen-only": t("Screen only"),
    "broll-over-voice": t("B-roll over voice"),
    custom: t("Custom"),
  };
}

/** A 20×28 drawing of the layout: the face is a circle, the screen or B-roll a filled block. */
export const LayoutIcon: React.FC<{ layout: LayoutId; className?: string }> = ({ layout, className }) => {
  const face = (cx: number, cy: number, r: number) => <circle cx={cx} cy={cy} r={r} fill="currentColor" opacity={0.9} />;
  const block = (y: number, h: number) => <rect x={2} y={y} width={16} height={h} rx={1} fill="currentColor" opacity={0.45} />;
  return (
    <svg viewBox="0 0 20 28" width={20} height={28} aria-hidden className={className}>
      <rect x={0.5} y={0.5} width={19} height={27} rx={2.5} fill="none" stroke="currentColor" opacity={0.6} />
      {layout === "face-close" && face(10, 13, 6)}
      {layout === "face-full" && (
        <>
          {face(10, 11, 3.5)}
          <rect x={5} y={16} width={10} height={8} rx={3} fill="currentColor" opacity={0.7} />
        </>
      )}
      {layout === "face-top-screen-bottom" && (
        <>
          {face(10, 7.5, 3.5)}
          {block(15, 10)}
        </>
      )}
      {layout === "screen-only" && block(3, 22)}
      {layout === "broll-over-voice" && (
        <>
          {block(3, 22)}
          <path d="M7 20 l3 -4 l3 4" stroke="currentColor" fill="none" strokeWidth={1.2} />
        </>
      )}
      {layout === "custom" && <text x={10} y={18} fontSize={10} textAnchor="middle" fill="currentColor">?</text>}
    </svg>
  );
};

export const LayoutSelect: React.FC<{ value: LayoutId; onChange: (layout: LayoutId) => void; label: string; suggested?: boolean }> = ({ value, onChange, label, suggested }) => {
  const t = useT();
  const labels = layoutLabels(t);
  return (
    // The drawing is the control; the names are in its menu and its tooltip.
    <label className="relative grid h-[44px] w-[44px] place-items-center rounded-[8px] text-fg-2 focus-within:outline focus-within:outline-2 focus-within:outline-emph hover:bg-hover hover:text-fg" title={suggested ? `${labels[value]} · ${t("suggested")}` : labels[value]}>
      <LayoutIcon layout={value} className="shrink-0" />
      <span className="sr-only">{label}</span>
      <select
        data-testid="plan-layout"
        value={value}
        onChange={(event) => onChange(event.target.value as LayoutId)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        {LAYOUT_IDS.map((id) => (
          <option key={id} value={id}>{labels[id]}</option>
        ))}
      </select>
      {suggested && <span className="sr-only">{t("suggested")}</span>}
    </label>
  );
};
