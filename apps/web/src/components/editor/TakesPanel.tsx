import { useEffect, useMemo, useState } from "react";
import { buildTakeLines, resolveTakeBoard, type BoardLine, type MediaItem, type Take } from "@openreel/core";
import { Button } from "@openreel/ui";
import { ArrowDown, ArrowUp, GripVertical, ListVideo, Lock, Play } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { translateNow } from "@openreel/i18n/translate";
import { useProjectStore } from "../../stores/project-store";
import { getSourceTranscriptStore, useSourceTranscripts } from "../../stores/source-transcript-store";
import { getTakesStore, useTakes } from "../../stores/takes-store";
import { toast } from "../../stores/notification-store";
import { takeSourcesOf } from "../../services/takes/sources";
import { playTake } from "../../services/takes/play-take";
import { formatFrameTimecode } from "../../utils/frame-timecode";

/**
 * Takes: every spoken line of the project's transcribed clips with its attempts. Clicking an attempt plays it, its
 * radio button chooses it, and lines can be dragged into a new order. Choices and order made here are manual: they are
 * saved apart from the project's undo history and are locked against agents. The timeline is not changed.
 */
const DRAG_TYPE = "application/x-cobble-take-line";

const CHIP = "rounded border border-border px-1 text-[10px] leading-4";

function Signals({ take }: { take: Take }) {
  const t = useT();
  const { cutOff, restart, fillers, longPauseBefore, longPauseAfter, pauseBefore, pauseAfter } = take.signals;
  if (!cutOff && !restart && !fillers.length && !longPauseBefore && !longPauseAfter) return null;
  return (
    <span className="mt-0.5 flex flex-wrap gap-1" data-testid="take-signals">
      {cutOff && <span className={`${CHIP} text-accent`} data-signal="cut-off">{t("Cut off")}</span>}
      {restart && <span className={`${CHIP} text-accent`} data-signal="restart">{t("Restart")}</span>}
      {fillers.length > 0 && (
        <span className={`${CHIP} text-fg-2`} data-signal="filler" title={fillers.join(", ")}>
          {t("Fillers: {count}", { count: fillers.length })}
        </span>
      )}
      {longPauseBefore && (
        <span className={`${CHIP} text-fg-3`} data-signal="pause-before">
          {t("Long pause before ({seconds} s)", { seconds: pauseBefore.toFixed(1) })}
        </span>
      )}
      {longPauseAfter && pauseAfter !== null && (
        <span className={`${CHIP} text-fg-3`} data-signal="pause-after">
          {t("Long pause after ({seconds} s)", { seconds: pauseAfter.toFixed(1) })}
        </span>
      )}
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
    <li className="flex items-center gap-2 py-0.5" data-testid="takes-media" data-media-id={media.id} data-status={status}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-fg-2">{media.name}</span>
        {busy ? (
          <span className="block truncate text-fg-3" role="status" data-testid="takes-progress">
            {entry?.message ?? t("Transcribing…")}
          </span>
        ) : queued ? (
          <span className="block text-fg-3" data-testid="takes-progress">{t("Waiting")}</span>
        ) : status === "offline" ? (
          <span className="block text-fg-3">{t("This media is offline. Relink it to work with its transcript.")}</span>
        ) : failed ? (
          <span className="block text-accent" role="alert" data-testid="takes-error">{entry?.error ?? t("Transcription stopped before it finished. Try again.")}</span>
        ) : again ? (
          <>
            {entry?.done && <span className="block text-fg-3" data-testid="takes-done">{entry.done}</span>}
            {estimated && <span className="block text-fg-3">{t("Word times are estimated.")}</span>}
          </>
        ) : null}
      </span>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="h-7 px-2 text-[11px]"
        disabled={busy || queued || status === "offline" || status === "checking" || status === "idle"}
        data-testid="takes-transcribe"
        onClick={() => void getSourceTranscriptStore().getState().transcribe(media)}
      >
        {failed ? t("Retry") : again ? t("Transcribe again") : t("Transcribe")}
      </Button>
    </li>
  );
}

export function TakesPanel() {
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
    void work.catch(() => toast.warning(translateNow("Takes"), translateNow("Saved take choices could not be read.")));
  const choose = (take: Take) => report(getTakesStore().getState().choose(projectId, lines, take.id, "manual"));
  const move = (lineId: string, toIndex: number) =>
    report(getTakesStore().getState().move(projectId, lines, lineId, toIndex, "manual"));
  const play = (take: Take) => {
    const outcome = playTake(take);
    if (!outcome.success) toast.warning(translateNow("Takes"), outcome.message ?? "");
  };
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
      className={`border-b border-border px-2 py-1.5 ${over === line.id && dragged !== line.id ? "bg-accent/15" : ""} ${dragged === line.id ? "opacity-60" : ""}`}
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
        className="flex cursor-grab items-center gap-1 text-fg-3"
      >
        <GripVertical size={12} aria-hidden />
        <span className="font-semibold text-fg-2">{t("Line {number}", { number: index + 1 })}</span>
        <span>{line.takes.length === 1 ? t("1 take") : t("{count} takes", { count: line.takes.length })}</span>
        <span className="ml-auto flex">
          <Button type="button" variant="ghost" size="icon" className="h-5 w-5" aria-label={t("Move line {number} up", { number: index + 1 })} disabled={index === 0} onClick={() => move(line.id, index - 1)}>
            <ArrowUp size={11} aria-hidden />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="h-5 w-5" aria-label={t("Move line {number} down", { number: index + 1 })} disabled={index === shown.length - 1} onClick={() => move(line.id, index + 1)}>
            <ArrowDown size={11} aria-hidden />
          </Button>
        </span>
      </div>
      <ul role="radiogroup" aria-label={t("Attempts at line {number}", { number: index + 1 })} className="mt-1 flex flex-col gap-1">
        {line.takes.map((take, attempt) => {
          const chosen = take.id === line.chosen.id;
          return (
            <li
              key={take.id}
              data-testid="take"
              data-take-id={take.id}
              data-chosen={chosen ? "true" : undefined}
              className={`flex items-start gap-1.5 rounded border-l-2 px-1.5 py-1 ${chosen ? "border-accent bg-bg-2" : "border-transparent hover:bg-bg-2"}`}
            >
              {/* A click, not a change: choosing the take already picked by default still locks it. */}
              <input
                type="radio"
                name={`take-line-${line.id}`}
                checked={chosen}
                onChange={() => undefined}
                onClick={() => choose(take)}
                onKeyDown={(event) => event.stopPropagation()}
                aria-label={t("Use take {number} for line {line}", { number: attempt + 1, line: index + 1 })}
                data-testid="take-choose"
                className="mt-0.5 shrink-0 accent-[var(--accent)]"
              />
              <button
                type="button"
                data-testid="take-play"
                aria-label={t("Play take {number} of line {line}", { number: attempt + 1, line: index + 1 })}
                onClick={() => play(take)}
                className="min-w-0 flex-1 text-left"
              >
                <span className={`block break-words ${chosen ? "text-fg" : "text-fg-2"}`}>{take.text}</span>
                <span className="flex items-center gap-1 text-fg-3">
                  <Play size={9} aria-hidden />
                  <span className="font-mono tabular-nums">{tc(take.start)} – {tc(take.end)}</span>
                  {manyFiles && <span className="min-w-0 truncate">{take.mediaName}</span>}
                </span>
                {chosen && (
                  <span className="flex items-center gap-1 text-accent" data-testid="take-chosen" data-chosen-by={line.chosenBy}>
                    {line.chosenBy === "manual" && <Lock size={9} aria-hidden />}
                    {line.chosenBy === "manual"
                      ? t("Chosen by you (locked)")
                      : line.chosenBy === "agent"
                        ? t("Chosen by the agent")
                        : t("Chosen automatically")}
                  </span>
                )}
                <Signals take={take} />
              </button>
            </li>
          );
        })}
      </ul>
    </li>
  );

  return (
    <section className="cobble-takes flex min-h-0 flex-1 flex-col text-[11px] text-fg" aria-label={t("Takes")} data-testid="takes-panel">
      <header className="border-b border-border px-3 py-3">
        <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
          <ListVideo size={14} aria-hidden />
          {t("Takes")}
          <span className="rounded-full bg-bg-2 px-1.5 text-[11px] font-normal text-fg-muted" data-testid="takes-count">
            {shown.length}
          </span>
        </h2>
        <p className="mt-1 text-fg-3">{t("Click a take to play it. Your choices stay put when you undo, and the timeline is not changed.")}</p>
        {loadFailed && <p role="alert" className="mt-1 text-accent">{t("Saved take choices could not be read.")}</p>}
        {unsaved && <p role="alert" className="mt-1 text-accent">{t("Take choices could not be saved. They last until this tab closes.")}</p>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {waiting.length > 0 && (
          <div className="border-b border-border px-3 py-2">
            <ul>
              {waiting.map((media) => (
                <TranscribeRow key={media.id} media={media} />
              ))}
            </ul>
            <p className="mt-1 text-fg-3">{t("Clips are transcribed on this computer, one at a time, and the result is remembered for each file.")}</p>
          </div>
        )}
        {spoken.length === 0 ? (
          <p className="px-4 py-8 text-center text-fg-3">{t("Import a video or audio clip to find its takes.")}</p>
        ) : shown.length === 0 ? (
          <p className="px-4 py-8 text-center text-fg-3" data-testid="takes-empty">{t("No takes yet. Transcribe a clip with speech in it.")}</p>
        ) : (
          <ol aria-label={t("Lines")}>{shown.map(lineRow)}</ol>
        )}
      </div>
    </section>
  );
}

export default TakesPanel;
