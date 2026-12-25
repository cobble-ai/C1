import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import type { ClipKind, MediaItem, MediaKindTag } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { useClipPicture } from "../../../services/clip-picture";
import { hasSound } from "../../../services/auto-transcribe";
import { getSourceTranscriptStore, type SourceTranscriptEntry } from "../../../stores/source-transcript-store";
import { explainUndecodableVideo } from "../../editor/preview/undecodable-reason";
import type { BrokenClip } from "../../../video-plan/new-video-actions";

/** A length as m:ss, or h:mm:ss. Empty when it is not known. */
export function clipLength(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export const KIND_ORDER: readonly ClipKind[] = ["talking", "broll", "screen"];

export function BrokenRow({ clip, onDismiss }: { clip: BrokenClip; onDismiss: () => void }) {
  const t = useT();
  return (
    <li className="cb-nv-clip" data-testid="nv-broken" data-broken role="alert">
      <div className="cb-nv-thumb" aria-hidden>{t("No picture")}</div>
      <div className="cb-nv-name">
        <strong title={clip.name}>{clip.name}</strong>
        <span className="bad">{clip.reason}</span>
      </div>
      <div className="cb-nv-side">
        <button type="button" className="cb-nv-btn" onClick={onDismiss} aria-label={t("Remove {name} from the list", { name: clip.name })}>{t("Remove")}</button>
      </div>
    </li>
  );
}

export function PendingRow({ name }: { name: string }) {
  const t = useT();
  return (
    <li className="cb-nv-clip" data-testid="nv-adding" role="status">
      <div className="cb-nv-thumb" aria-hidden>…</div>
      <div className="cb-nv-name">
        <strong title={name}>{name}</strong>
        <span>{t("Adding…")}</span>
      </div>
      <span />
    </li>
  );
}

/** What the transcription is doing, in words, and how far along (0..1) when that is known. */
export function transcriptStatus(item: MediaItem, entry: SourceTranscriptEntry | undefined, t: ReturnType<typeof useT>): { text: string; progress: number | null; state: string } {
  if (!hasSound(item)) return { text: t("No sound"), progress: null, state: "silent" };
  switch (entry?.status) {
    case "ready": return { text: t("Transcribed"), progress: null, state: "ready" };
    case "transcribing": return { text: entry.progress != null ? t("Transcribing {percent}%", { percent: Math.round(entry.progress * 100) }) : t("Transcribing…"), progress: entry.progress ?? null, state: "transcribing" };
    case "queued": return { text: t("Waiting to transcribe"), progress: null, state: "queued" };
    case "error": return { text: entry.error ?? t("Could not transcribe this clip."), progress: null, state: "error" };
    case "offline": return { text: t("This clip is not available. Add it again."), progress: null, state: "error" };
    default: return { text: t("Getting ready to transcribe"), progress: null, state: "waiting" };
  }
}

/** A video whose format this browser can't draw. Asked only while there is no picture. */
function useNoPicture(item: MediaItem, picture: boolean): boolean {
  const [cannot, setCannot] = useState(false);
  const { blob, type } = item;
  useEffect(() => {
    setCannot(false);
    if (picture || type !== "video" || !blob) return;
    let live = true;
    void explainUndecodableVideo(blob, false).then((why) => { if (live) setCannot(why !== null); });
    return () => { live = false; };
  }, [picture, type, blob]);
  return cannot;
}

export function ClipRow({ item, entry, tag, onRetag, onRemove }: {
  item: MediaItem;
  entry: SourceTranscriptEntry | undefined;
  /** null while the kind is being checked. */
  tag: MediaKindTag | null;
  onRetag: (kind: ClipKind) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const status = transcriptStatus(item, entry, t);
  const names: Record<ClipKind, string> = { talking: t("Talking"), broll: t("B-roll"), screen: t("Screen") };
  const length = clipLength(item.metadata.duration);
  const picture = useClipPicture(item);
  const noPicture = useNoPicture(item, Boolean(picture));
  return (
    <li className="cb-nv-clip" data-testid="nv-clip" data-media-id={item.id} data-kind={tag?.kind ?? "checking"} data-status={status.state}>
      <div className="cb-nv-thumb" data-upright={(item.metadata.height ?? 0) > (item.metadata.width ?? 0) || undefined}>
        {picture ? <img src={picture} alt="" /> : <span aria-hidden>{item.type === "audio" ? t("Audio") : t("No picture")}</span>}
        {length && <span className="len" data-testid="nv-clip-length">{length}</span>}
        {status.state === "transcribing" && (
          <div className="progress" role="progressbar" aria-label={t("Transcription progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.progress == null ? undefined : Math.round(status.progress * 100)}>
            <span style={{ width: `${Math.round((status.progress ?? 0) * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="cb-nv-name">
        <strong title={item.name}>{item.name}</strong>
        <span data-testid="nv-clip-status" role={status.state === "error" ? "alert" : undefined}>{status.text}</span>
        {noPicture && <span className="bad" role="alert" data-testid="nv-clip-no-picture">{t("This browser can't show this clip's format. Save it as MP4 (H.264), then add that instead.")}</span>}
        {item.metadata.soundLinedUp && <span data-testid="nv-clip-lined-up">{t("Its sound was out of step, so I lined it up. Check the lips.")}</span>}
      </div>
      <div className="cb-nv-side">
        {status.state === "error" && entry?.status === "error" && <button type="button" className="cb-nv-btn" data-testid="nv-clip-again" onClick={() => void getSourceTranscriptStore().getState().transcribe(item)}>{t("Try again")}</button>}
        <select
          className="cb-nv-kind"
          data-testid="nv-kind"
          data-person={tag?.chosenBy === "person" || undefined}
          aria-label={t("Kind of {name}", { name: item.name })}
          title={tag?.reason}
          value={tag?.kind ?? ""}
          onChange={(event) => onRetag(event.target.value as ClipKind)}
        >
          {!tag && <option value="" disabled>{t("Checking…")}</option>}
          {KIND_ORDER.map((kind) => <option key={kind} value={kind}>{names[kind]}</option>)}
        </select>
        <button type="button" className="cb-nv-btn" onClick={onRemove} aria-label={t("Remove {name}", { name: item.name })} title={t("Remove")}><Trash2 aria-hidden /></button>
      </div>
    </li>
  );
}
