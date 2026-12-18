import { useEffect, useMemo, useRef, useState } from "react";
import { buildTakeLines, resolveTakeBoard, type BoardLine, type MediaItem, type Take } from "@openreel/core";
import { ArrowDown, ArrowUp, Lock, Play } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { translateNow } from "@openreel/i18n/translate";
import { useProjectStore } from "../../stores/project-store";
import { getSourceTranscriptStore, useSourceTranscripts } from "../../stores/source-transcript-store";
import { getTakesStore, useTakes } from "../../stores/takes-store";
import { toast } from "../../stores/notification-store";
import { takeSourcesOf } from "../../services/takes/sources";
import { playTake, stopTake } from "../../services/takes/play-take";
import { formatFrameTimecode } from "../../utils/frame-timecode";

/**
 * Footage: every spoken line of the project's transcribed clips with its attempts (each one a clip). Hovering a clip
 * plays it in the Source monitor, clicking it chooses it, and lines can be dragged into a new order. Choices and order made here are manual: they are
 * saved apart from the project's undo history and are locked against agents. The timeline is not changed.
 */
const DRAG_TYPE = "application/x-cobble-take-line";

/** How long the pointer rests on a clip before it plays. */
export const HOVER_DELAY_MS = 250;

/** What the clip's words show: a cut-off ending, a restart, fillers, long pauses. Read out as the chip's title. */
function signalWords(take: Take): string[] {
  const { cutOff, restart, fillers, longPauseBefore, longPauseAfter, pauseBefore, pauseAfter } = take.signals;
  return [
    cutOff ? translateNow("Cut off") : "",
    restart ? translateNow("Restart") : "",
    fillers.length ? translateNow("Fillers: {count}", { count: fillers.length }) : "",
    longPauseBefore ? translateNow("Long pause before ({seconds} s)", { seconds: pauseBefore.toFixed(1) }) : "",
    longPauseAfter && pauseAfter !== null ? translateNow("Long pause after ({seconds} s)", { seconds: pauseAfter.toFixed(1) }) : "",
  ].filter(Boolean);
}

function Signals({ take }: { take: Take }) {
  const t = useT();
  const { cutOff, restart, fillers, longPauseBefore, longPauseAfter, pauseBefore, pauseAfter } = take.signals;
  if (!cutOff && !restart && !fillers.length && !longPauseBefore && !longPauseAfter) return null;
  // Kept for screen readers; on screen the chip carries a mark and the words are its title.
  return (
    <span className="sr-only" data-testid="take-signals">
      {cutOff && <span data-signal="cut-off">{t("Cut off")}</span>}
      {restart && <span data-signal="restart">{t("Restart")}</span>}
      {fillers.length > 0 && <span data-signal="filler">{t("Fillers: {count}", { count: fillers.length })}</span>}
      {longPauseBefore && <span data-signal="pause-before">{t("Long pause before ({seconds} s)", { seconds: pauseBefore.toFixed(1) })}</span>}
      {longPauseAfter && pauseAfter !== null && <span data-signal="pause-after">{t("Long pause after ({seconds} s)", { seconds: pauseAfter.toFixed(1) })}</span>}
    </span>
  );
}

function TranscribeRow({ media }: { media: MediaItem }) {
  const t = useT();
  const entry = useSourceTranscripts((s) => s.entries[media.id]);
  const status = entry?.status ?? "idle";
  const busy = status === "transcribing";
  const queued = status === "queued";
  const failed = status === "error";
  const again = status === "ready";
  const estimated = again && entry?.record?.engine === "whisper";
  return (
    <li className="cb-lines-media" data-testid="takes-media" data-media-id={media.id} data-status={status}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-fg">{media.name}</span>
        {busy ? (
          <span className="block truncate" role="status" data-testid="takes-progress">
            {entry?.message ?? t("Transcribing…")}
          </span>
        ) : queued ? (
          <span className="block" data-testid="takes-progress">{t("Waiting")}</span>
        ) : status === "offline" ? (
          <span className="block">{t("Offline. Relink it to use its words.")}</span>
        ) : failed ? (
          <span className="block text-fg" role="alert" data-testid="takes-error">{entry?.error ?? t("Transcription stopped before it finished. Try again.")}</span>
        ) : again ? (
          <>
            {entry?.done && <span className="block" data-testid="takes-done">{entry.done}</span>}
            {estimated && <span className="block">{t("Word times are estimated.")}</span>}
          </>
        ) : null}
      </span>
      <button
        type="button"
        className="cb-chip"
        disabled={busy || queued || status === "offline" || status === "checking" || status === "idle"}
        data-testid="takes-transcribe"
        title={t("Transcribed on this computer; the words are remembered for the file.")}
        onClick={() => void getSourceTranscriptStore().getState().transcribe(media)}
      >
        {failed ? t("Retry") : again ? t("Transcribe again") : t("Transcribe")}
      </button>
    </li>
  );
}

export function FootagePanel() {
  const t = useT();
  const projectId = useProjectStore((s) => s.project.id);
  const items = useProjectStore((s) => s.project.mediaLibrary.items);
  const frameRate = useProjectStore((s) => s.project.settings.frameRate) || 30;
  const entries = useSourceTranscripts((s) => s.entries);
  const board = useTakes((s) => s.boards[projectId]);
  const unsaved = useTakes((s) => s.unsaved[projectId]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const spoken = useMemo(() => items.filter((media) => media.type !== "image"), [items]);

  // Look cached transcripts up (hashes the files; never transcribes by itself).
  useEffect(() => {
    void getSourceTranscriptStore().getState().refreshAll(spoken);
  }, [spoken]);

  useEffect(() => {
    setLoadFailed(false);
    getTakesStore()
      .getState()
      .load(projectId)
      .catch(() => setLoadFailed(true));
  }, [projectId]);

  const lines = useMemo(() => buildTakeLines(takeSourcesOf(items, entries)), [items, entries]);
  const shown = useMemo(() => (board ? resolveTakeBoard(lines, board) : []), [lines, board]);

  // Clips with no transcript yet, and clips whose old transcript only guesses the word times.
  const waiting = spoken.filter((media) => {
    const entry = entries[media.id];
    return entry?.status !== "ready" || entry.record?.engine === "whisper" || Boolean(entry.done);
  });
  const manyFiles = new Set(lines.flatMap((line) => line.takes.map((take) => take.mediaHash))).size > 1;
  const tc = (seconds: number) => formatFrameTimecode(seconds, frameRate);

  const report = (work: Promise<{ ok: boolean }>) =>
    void work.catch(() => toast.warning(translateNow("Footage"), translateNow("Saved clip choices could not be read.")));
  const choose = (take: Take) => report(getTakesStore().getState().choose(projectId, lines, take.id, "manual"));
  const move = (lineId: string, toIndex: number) =>
    report(getTakesStore().getState().move(projectId, lines, lineId, toIndex, "manual"));
  const play = (take: Take) => {
    const outcome = playTake(take);
    if (!outcome.success) toast.warning(translateNow("Footage"), outcome.message ?? "");
  };
  // Hover plays a clip after a short pause, so sweeping the pointer across the list does not jump the monitor.
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const clearHover = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  const startPreview = (take: Take) => {
    clearHover();
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = null;
      const outcome = playTake(take);
      if (outcome.success) setHovered(take.id);
    }, HOVER_DELAY_MS);
  };
  const endPreview = (take: Take) => {
    clearHover();
    if (hovered !== take.id) return;
    setHovered(null);
    stopTake();
  };
  useEffect(() => clearHover, []);
  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };

  const lineRow = (line: BoardLine, index: number) => (
    <li
      key={line.id}
      data-testid="take-line"
      data-line-id={line.id}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(line.id);
      }}
      onDrop={(event) => {
        const lineId = event.dataTransfer.getData(DRAG_TYPE);
        if (!lineId) return;
        event.preventDefault();
        event.stopPropagation();
        endDrag();
        move(lineId, index);
      }}
      className="cb-line"
      data-over={over === line.id && dragged !== line.id ? "true" : undefined}
      data-dragged={dragged === line.id ? "true" : undefined}
    >
      <div
        draggable
        data-testid="take-line-handle"
        title={t("Drag to reorder")}
        onDragStart={(event) => {
          event.dataTransfer.setData(DRAG_TYPE, line.id);
          event.dataTransfer.effectAllowed = "move";
          setDragged(line.id);
        }}
        onDragEnd={endDrag}
        className="cb-line-head"
      >
        <span className="cb-line-text" title={line.chosen.text}>{line.chosen.text}</span>
        <span className="cb-line-count">{line.takes.length === 1 ? t("1 clip") : t("{count} clips", { count: line.takes.length })}</span>
        <span className="cb-line-move">
          <button type="button" className="cb-icon" data-small aria-label={t("Move line {number} up", { number: index + 1 })} disabled={index === 0} onClick={() => move(line.id, index - 1)}>
            <ArrowUp aria-hidden />
          </button>
          <button type="button" className="cb-icon" data-small aria-label={t("Move line {number} down", { number: index + 1 })} disabled={index === shown.length - 1} onClick={() => move(line.id, index + 1)}>
            <ArrowDown aria-hidden />
          </button>
        </span>
      </div>
      <ul role="radiogroup" aria-label={t("Clips for line {number}", { number: index + 1 })} className="cb-line-clips">
        {line.takes.map((take, attempt) => {
          const chosen = take.id === line.chosen.id;
          const previewing = hovered === take.id;
          const signals = signalWords(take);
          const words = [`${tc(take.start)} – ${tc(take.end)}`, manyFiles ? take.mediaName : "", take.text, ...signals].filter(Boolean).join("\n");
          return (
            <li
              key={take.id}
              data-testid="take"
              data-take-id={take.id}
              data-chosen={chosen ? "true" : undefined}
              data-previewing={previewing ? "true" : undefined}
              onMouseEnter={() => startPreview(take)}
              onMouseLeave={() => endPreview(take)}
              className="cb-take"
            >
              {/* A click, not a change: choosing the clip already picked by default still locks it. */}
              <input
                type="radio"
                name={`take-line-${line.id}`}
                checked={chosen}
                onChange={() => undefined}
                onClick={() => choose(take)}
                onKeyDown={(event) => event.stopPropagation()}
                aria-label={t("Use clip {number} for line {line}", { number: attempt + 1, line: index + 1 })}
                data-testid="take-choose"
                className="sr-only"
              />
              <button type="button" data-testid="take-pick" title={words} onClick={() => choose(take)} className="cb-take-chip">
                {t("Clip {number}", { number: attempt + 1 })}
                {signals.length > 0 && <span className="cb-take-mark" aria-hidden />}
                {chosen && (
                  <span className="cb-take-chosen" data-testid="take-chosen" data-chosen-by={line.chosenBy}
                    aria-label={line.chosenBy === "manual" ? t("Chosen by you (locked)") : line.chosenBy === "agent" ? t("Chosen by the agent") : t("Chosen automatically")}>
                    {line.chosenBy === "manual" ? <Lock aria-hidden /> : null}
                  </span>
                )}
                {previewing && <span className="sr-only" data-testid="take-previewing">{t("Playing")}</span>}
              </button>
              <Signals take={take} />
              <button
                type="button"
                className="cb-take-play"
                data-testid="take-play"
                aria-label={t("Play clip {number} of line {line}", { number: attempt + 1, line: index + 1 })}
                title={t("Play clip {number} of line {line}", { number: attempt + 1, line: index + 1 })}
                onClick={() => play(take)}
              >
                <Play aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </li>
  );

  return (
    <section className="cobble-takes cb-lines" aria-label={t("Footage")} data-testid="takes-panel">
      {loadFailed && <p role="alert" className="cb-lines-alert">{t("Saved clip choices could not be read.")}</p>}
      {unsaved && <p role="alert" className="cb-lines-alert">{t("Clip choices could not be saved. They last until this tab closes.")}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {waiting.length > 0 && (
          <ul className="cb-lines-waiting">
            {waiting.map((media) => (
              <TranscribeRow key={media.id} media={media} />
            ))}
          </ul>
        )}
        {spoken.length === 0 ? (
          <p className="cb-lines-empty">{t("Import a video or audio clip to see its lines.")}</p>
        ) : shown.length === 0 ? (
          <p className="cb-lines-empty" data-testid="takes-empty">{t("No spoken lines yet. Transcribe a clip with speech in it.")}</p>
        ) : (
          <ol aria-label={t("Lines")} className="cb-lines-list">{shown.map(lineRow)}</ol>
        )}
      </div>
    </section>
  );
}

export default FootagePanel;
