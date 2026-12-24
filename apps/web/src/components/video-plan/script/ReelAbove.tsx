import { useEffect, useState } from "react";
import { clockTime } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import type { comparisonFor } from "../../../video-plan/pacing";
import "./preview.css";

/** The studied reel's timeline, above the plan's on the same time scale: its shots, words, hook, and matching beats. */
export function ReelAbove({ found, scale }: { found: Pick<NonNullable<ReturnType<typeof comparisonFor>>, "comparison" | "reel" | "item">; scale: number }) {
  const t = useT();
  const { comparison, reel, item } = found;
  const [thumbs, setThumbs] = useState<Array<{ time: number; data: string }>>([]);
  useEffect(() => {
    let live = true;
    const code = item.source?.code;
    if (!code) return;
    void import("../../../services/instagram/study").then(({ framesFor }) => framesFor(code, item.source?.cutTimes ?? [], reel.seconds)).then((frames) => { if (live) setThumbs(frames); }, () => undefined);
    return () => { live = false; };
  }, [item.source?.code, item.source?.cutTimes, reel.seconds]);
  const pos = (seconds: number) => `${(Math.min(seconds, scale) / scale) * 100}%`;
  const near = (start: number, end: number) => thumbs.find((f) => f.time >= start && f.time < end);
  const words = (start: number, end: number) => reel.pieces.filter((p) => p.start < end && p.end > start).map((p) => p.text).join(" ");
  return (
    <div className="cb-pv-reel" data-testid="preview-reel" data-reel-id={reel.id}>
      <p className="cb-pv-numbers" data-testid="preview-pacing-numbers">
        <b>{reel.name}</b>{" · "}
        {t("theirs cuts every {theirs} s, yours every {yours} s; their payoff lands at {theirPayoff}, yours at {yourPayoff}", {
          theirs: String(comparison.theirs.cutEvery), yours: String(comparison.yours.cutEvery), theirPayoff: clockTime(comparison.theirs.payoffAt), yourPayoff: clockTime(comparison.yours.payoffAt),
        })}
      </p>
      <div className="cb-pv-row" data-roll="reel">
        <span className="cb-pv-rowname">{t("Theirs")}</span>
        <div className="cb-pv-track cb-pv-track-reel">
          {comparison.theirs.beats.map((beat, i) => {
            const frame = near(beat.start, beat.end);
            return (
              <span key={i} className="cb-pv-beat" data-testid="preview-reel-beat" data-kind={beat.kind || undefined} style={{ left: pos(beat.start), width: `calc(${pos(beat.end - beat.start)} - 2px)` }} title={words(beat.start, beat.end)}>
                {frame && <img alt="" src={`data:image/jpeg;base64,${frame.data}`} />}
                {beat.kind === "hook" && <small>{t("Hook")}</small>}
                {beat.kind === "payoff" && <small>{t("Payoff")}</small>}
              </span>
            );
          })}
        </div>
      </div>
      <svg className="cb-pv-links" data-testid="preview-pacing-links" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden>
        {comparison.links.map((link, i) => (
          <line key={i} data-kind={link.kind} x1={(Math.min(link.theirs, scale) / scale) * 100} y1={0} x2={(Math.min(link.yours, scale) / scale) * 100} y2={20} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    </div>
  );
}
