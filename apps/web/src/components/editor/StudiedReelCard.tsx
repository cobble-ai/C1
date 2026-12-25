/**
 * A reel studied from Instagram (prompt 19), as a card: its thumbnail (through the bridge), who posted it and its
 * real numbers, then Claude's breakdown as short labelled lines, or a note that Claude Code writes the breakdown.
 * The video stays in the bridge's data folder until the person deletes it here. Used on the inspiration board and
 * in the script dock's Inspiration tab.
 */
import { useState } from "react";
import { Eye, Heart, Loader2, MessageCircle } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { compact, igCacheDelete } from "../../services/instagram/ig-api";
import { useInspirationStore, type InspirationItem, type ReelBreakdown } from "../../stores/inspiration-store";
import { useInstagramStore } from "../../stores/instagram-store";
import { IgImage } from "./IgImage";
import { useProjectStore } from "../../stores/project-store";
import { comparableReels, openCompare } from "../../video-plan/pacing";
import "../video-plan/script/script-ig.css";

export const BREAKDOWN_LABEL: Record<keyof ReelBreakdown, string> = {
  hook: "Hook",
  format: "Format",
  pace: "Pace",
  captions: "Captions",
  roll: "Roll",
  length: "Length",
  payoff: "Payoff",
  numbers: "Numbers",
  whyItWorked: "Why it may have worked",
};

/** The card's rows (prompt 20, part 4). Length and the numbers are in the card's header and in what Claude reads. */
const CARD_KEYS: (keyof ReelBreakdown)[] = ["hook", "format", "pace", "captions", "roll", "payoff", "whyItWorked"];
const CARD_LABEL: Partial<Record<keyof ReelBreakdown, string>> = { roll: "A-roll / B-roll", whyItWorked: "Why it may have worked (a guess)" };

/** The study step, said as what is done and what is next ("transcript done, finding cuts"). */
export function stepWords(t: (key: string) => string, step: string): string {
  if (step === "Downloading") return t("downloading the reel");
  if (step === "Listening") return t("transcribing");
  if (step === "Looking at the picture") return t("transcript done, finding cuts");
  if (step === "Picking frames") return t("cuts found, picking frames");
  return t(step);
}

export function StudiedReelCard({ item }: { item: InspirationItem }) {
  const planned = useProjectStore((s) => (s.project.videoPlan?.plan.lines.length ?? 0) > 0);
  const canCompare = planned && comparableReels([item]).length > 0;
  const t = useT();
  const [busy, setBusy] = useState<"" | "video" | "all">("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const source = item.source;
  const code = source?.code;
  const progress = useInstagramStore((st) => (st.study?.active && st.study.codes[Math.min(st.study.done, st.study.codes.length - 1)] === code ? st.study.step : null));
  if (!source) return null;
  const store = useInspirationStore.getState;

  const deleteVideo = async () => {
    setBusy("video");
    setError("");
    try {
      await igCacheDelete(source.code, true);
      store().setStudied(item.id, { videoKept: false });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy("");
    }
  };
  const deleteAll = async () => {
    setBusy("all");
    setError("");
    if (!item.videoKept || source.platform === "file") {
      // The video is gone already: the notes go now, and the cache is asked to forget the rest if it can.
      store().remove(item.id);
      if (source.platform !== "file") void igCacheDelete(source.code, false).catch(() => undefined);
      return;
    }
    try {
      await igCacheDelete(source.code, false);
      store().remove(item.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
      setBusy("");
    }
  };

  const breakdown = item.breakdown;
  return (
    <article className="cb-ig-card" data-testid="studied-reel" data-code={source.code}>
      <span className="cb-ig-card-frame"><IgImage url={source.thumb} className="cb-ig-thumb" /></span>
      <div className="cb-ig-card-main">
        <div className="cb-ig-card-who">
          <p className="cb-ig-name">{source.platform === "file" ? source.name : source.handle ? `@${source.handle}` : t("Instagram")}</p>
          <p className="cb-ig-stats">
            {source.views !== null && <span className="cb-ig-num"><Eye aria-hidden /><span title={t("{count} views", { count: compact(source.views) })}>{compact(source.views)}</span></span>}
            {source.likes !== null && <span className="cb-ig-num"><Heart aria-hidden /><span title={t("{count} likes", { count: compact(source.likes) })}>{compact(source.likes)}</span></span>}
            {source.comments !== null && <span className="cb-ig-num"><MessageCircle aria-hidden /><span title={t("{count} comments", { count: compact(source.comments) })}>{compact(source.comments)}</span></span>}
          </p>
          {item.status === "reading" && <p className="cb-ig-status" role="status" data-testid="insp-progress"><Loader2 aria-hidden className="cb-spin" />{t("Studying…")}{progress && <> {stepWords(t, progress)}</>}</p>}
          {item.status === "failed" && item.notes.length > 0 && <p className="cb-ig-error" role="alert">{item.notes.map((note) => t(note)).join(" ")}</p>}
        </div>
      {breakdown ? (
        <dl className="cb-ig-breakdown" data-testid="insp-breakdown">
          {CARD_KEYS.filter((key) => breakdown[key]?.trim()).slice(0, open ? undefined : 1).map((key) => (
            <div key={key}>
              <dt>{t(CARD_LABEL[key] ?? BREAKDOWN_LABEL[key])}</dt>
              <dd>{breakdown[key]}</dd>
            </div>
          ))}
        </dl>
      ) : item.status !== "reading" ? (
        <p className="cb-ig-note">{t("Connect Claude for the full breakdown")}</p>
      ) : null}
      {error && <p className="cb-ig-error" role="alert">{t(error)}</p>}
      <div className="cb-ig-card-actions">
        {canCompare && (
          <button type="button" className="cb-ig-btn" data-testid="insp-compare" onClick={() => openCompare(item.id)}>{t("Compare with my plan")}</button>
        )}
        <button type="button" className="cb-ig-btn" data-quiet data-testid="insp-more" aria-expanded={open} onClick={() => setOpen((on) => !on)}>{open ? t("Less") : t("More")}</button>
        {open && item.videoKept && (
          <button type="button" className="cb-ig-btn" data-testid="insp-delete-video" disabled={busy !== ""} onClick={() => void deleteVideo()}>
            {busy === "video" && <Loader2 aria-hidden className="cb-spin" />}{t("Delete the video, keep the notes")}
          </button>
        )}
        {open && <button type="button" className="cb-ig-btn" data-danger data-testid="insp-delete-all" disabled={busy !== ""} onClick={() => void deleteAll()}>
          {busy === "all" && <Loader2 aria-hidden className="cb-spin" />}{t("Delete everything")}
        </button>}
      </div>
      </div>
    </article>
  );
}
