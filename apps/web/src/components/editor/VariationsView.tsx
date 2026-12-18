import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Download, Loader2, Play, Sparkles, Star, Trash2 } from "lucide-react";
import { versionDifference, versionLength, type CutVersion } from "@openreel/core";
import { exportVersionsAsVideo } from "../../agent-bridge/export-mp4";
import { drawOpening, OPENING_FPS } from "../../agent-bridge/version-preview";
import { makeMainVersion, rememberVersion, removeVersion, switchToVersion } from "../../agent-bridge/version-timeline";
import { useAgentActivity } from "../../stores/agent-activity-store";
import { useEngineStore } from "../../stores/engine-store";
import { useTimelineStore } from "../../stores/timeline-store";
import { useVersions } from "../../stores/versions-store";
import { PanelState } from "./cobble/ui";
import { useT } from "@openreel/i18n/react";

/** Every version of the cut side by side, each looping how it opens. */
export function VariationsView({ onClose }: { onClose: () => void }) {
  const t = useT();
  const set = useVersions((state) => state.set);
  const main = set.versions.find((version) => version.id === set.mainId) ?? set.versions[0];
  const [chosen, setChosen] = useState<string[]>(() => set.versions.filter((version) => version.id !== set.mainId).map((version) => version.id));
  const [deleting, setDeleting] = useState("");
  const [message, setMessage] = useState("");
  const [exporting, setExporting] = useState(false);
  const known = useRef(new Set(set.versions.map((version) => version.id)));

  // A variation made while this is open starts out chosen, like the ones that were there.
  useEffect(() => {
    const fresh = set.versions.filter((version) => !known.current.has(version.id)).map((version) => version.id);
    if (!fresh.length) return;
    for (const id of fresh) known.current.add(id);
    setChosen((ids) => [...ids, ...fresh]);
  }, [set]);

  useEffect(() => {
    rememberVersion();
    useTimelineStore.getState().pause();
    // The editor's shortcuts stay off while it is covered: Delete here must not delete a clip there.
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  const attempt = (work: () => void) => {
    try {
      work();
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("That did not work."));
    }
  };
  const play = (id: string) => attempt(() => {
    switchToVersion(id);
    onClose();
    const timeline = useTimelineStore.getState();
    timeline.setLoopEnabled(false);
    timeline.seekTo(0);
    // The preview takes the new position once it has drawn paused; a seek and a play in the same moment play from the old one.
    window.setTimeout(timeline.play, 150);
  });
  const picked = set.versions.filter((version) => chosen.includes(version.id)).map((version) => version.id);
  const save = async () => {
    setExporting(true);
    setMessage(t("Exporting {count}…", { count: picked.length }));
    try {
      const files = await exportVersionsAsVideo(picked);
      setMessage(t("Saved {files}.", { files: files.filter((file) => file.name.endsWith(".mp4")).map((file) => file.name).join(", ") }));
    } catch (error) {
      setMessage(t("Export failed: {reason}", { reason: error instanceof Error ? error.message : t("unknown error") }));
    } finally {
      setExporting(false);
    }
  };

  return createPortal(
    <div role="dialog" aria-label={t("Variations")} data-testid="variations-view" className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg select-none">
      <div className="mx-auto w-full max-w-[1800px] px-6 py-6">
        <header className="mb-6 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-ui-lg font-semibold leading-7">{t("Variations")}</h1>
            <p className="text-ui-xs text-fg-2">{set.versions.length === 1 ? t("1 version") : t("{count} versions", { count: set.versions.length })} · {t("each one loops how it opens")}</p>
          </div>
          {message && <span role="status" className="text-ui-sm text-fg-2">{message}</span>}
          <button type="button" className="cb-btn" data-primary data-testid="variations-export" disabled={exporting || !picked.length} onClick={() => void save()}>
            {exporting ? <Loader2 className="cb-spin" aria-hidden /> : <Download aria-hidden />}{t("Export selected ({count})", { count: picked.length })}
          </button>
          <button type="button" className="cb-btn" onClick={onClose}><ArrowLeft aria-hidden />{t("Back to editor")}</button>
        </header>
        {set.versions.length < 2 && <PanelState kind="empty" icon={Sparkles} title={t("There is only the main cut")} text={t("Ask your agent for variations: “Make four variations: a question hook, a bold-claim hook, faster pace, and bigger captions.”")} />}
        <ul className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }}>
          {set.versions.map((version) => {
            const isMain = version.id === set.mainId;
            return (
              <li key={version.id} data-testid="variation-card" data-version-id={version.id} className={`flex flex-col overflow-hidden rounded-panel border bg-bg-1 ${version.id === set.currentId ? "border-accent" : "border-border"}`}>
                <button type="button" aria-label={t("Play {name}", { name: version.name })} onClick={() => play(version.id)} className="relative block w-full bg-black" style={{ height: "clamp(280px, 52vh, 620px)" }}>
                  <Opening version={version} />
                </button>
                <div className="flex flex-1 flex-col gap-2 p-3 text-ui-xs">
                  <div className="flex items-center gap-2 text-ui-sm font-semibold">
                    <input type="checkbox" className="size-4 accent-[var(--accent)]" aria-label={t("Export {name}", { name: version.name })} checked={chosen.includes(version.id)} onChange={(event) => setChosen((ids) => event.target.checked ? [...ids, version.id] : ids.filter((id) => id !== version.id))} />
                    <span className="min-w-0 flex-1 truncate" title={version.name}>{version.name}</span>
                    {isMain && <span className="text-ui-xs font-semibold text-accent">{t("Main")}</span>}
                  </div>
                  <p data-testid="variation-difference" className="text-fg-2">{isMain ? `${versionLength(version.edits).toFixed(1)} s` : versionDifference(main, version) || (version.brief ? t("Not changed yet. Asked for: {brief}", { brief: version.brief }) : t("Same as main"))}</p>
                  <Working id={version.id} />
                  {deleting === version.id ? (
                    <div className="mt-auto pt-2">
                      <p className="mb-2 text-fg-2">{t("Delete this one?")}</p>
                      <div className="flex gap-2">
                        <button type="button" className="cb-btn" data-testid="variation-delete-confirm" onClick={() => attempt(() => { removeVersion(version.id); setDeleting(""); })}><Trash2 aria-hidden />{t("Delete")}</button>
                        <button type="button" className="cb-btn" data-quiet onClick={() => setDeleting("")}>{t("Keep it")}</button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-auto flex flex-nowrap items-center gap-1 pt-2" data-testid="variation-actions">
                      <button type="button" className="cb-btn" data-quiet onClick={() => play(version.id)}><Play aria-hidden />{t("Play it all")}</button>
                      {!isMain && <button type="button" className="cb-btn" data-quiet onClick={() => attempt(() => makeMainVersion(version.id))}><Star aria-hidden />{t("Make main")}</button>}
                      {!isMain && <button type="button" className="cb-icon-btn ml-auto" data-quiet data-testid="variation-delete" aria-label={t("Delete")} title={t("Delete this variation")} disabled={exporting} onClick={() => setDeleting(version.id)}><Trash2 aria-hidden /></button>}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

/** What an agent is doing to this version right now. */
function Working({ id }: { id: string }) {
  const doing = useAgentActivity((state) => state.working[id]);
  return doing ? <p data-testid="variation-working" className="text-ui-xs text-accent">{doing}</p> : null;
}

/** The first seconds, drawn once per edit and looped. */
export function Opening({ version }: { version: CutVersion }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"drawing" | "ready" | string>("drawing");
  const engine = useEngineStore((store) => store.getVideoEngine());
  const { id, edits } = version;
  useEffect(() => {
    if (!engine) return;
    const abort = new AbortController();
    const frames: ImageBitmap[] = [];
    let raf = 0;
    let shown = -1;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const paint = (now: number) => {
      raf = requestAnimationFrame(paint);
      const target = canvas.current;
      if (!target || !frames.length) return;
      const index = still ? 0 : Math.floor((now / 1000) * OPENING_FPS) % frames.length;
      if (index === shown) return;
      shown = index;
      const frame = frames[index];
      if (target.width !== frame.width) target.width = frame.width;
      if (target.height !== frame.height) target.height = frame.height;
      target.getContext("2d")?.drawImage(frame, 0, 0);
    };
    // Let a burst of agent edits finish before drawing.
    const timer = window.setTimeout(() => {
      drawOpening(id, (frame) => { frames.push(frame); setState("ready"); }, abort.signal).then(
        () => { if (!abort.signal.aborted) canvas.current?.setAttribute("data-frames", String(frames.length)); },
        (error: unknown) => { if (!abort.signal.aborted) setState(error instanceof Error ? error.message : "No picture"); },
      );
      raf = requestAnimationFrame(paint);
    }, 250);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
      for (const frame of frames) frame.close();
    };
  }, [id, edits, engine]);
  return <>
    <canvas ref={canvas} data-testid="variation-opening" className="h-full w-full object-contain" />
    {state !== "ready" && <span className="absolute inset-0 flex items-center justify-center gap-2 text-ui-xs text-fg-2" role={state === "drawing" ? "status" : "alert"}>{state === "drawing" && <Loader2 className="size-4 cb-spin" aria-hidden />}{state === "drawing" ? t("Drawing the opening…") : state}</span>}
  </>;
}
