import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@openreel/ui";
import { versionDifference, versionLength, type CutVersion } from "@openreel/core";
import { exportVersionsAsVideo } from "../../agent-bridge/export-mp4";
import { drawOpening, OPENING_FPS } from "../../agent-bridge/version-preview";
import { makeMainVersion, rememberVersion, removeVersion, switchToVersion } from "../../agent-bridge/version-timeline";
import { useAgentActivity } from "../../stores/agent-activity-store";
import { useEngineStore } from "../../stores/engine-store";
import { useTimelineStore } from "../../stores/timeline-store";
import { useVersions } from "../../stores/versions-store";

/** Every version of the cut side by side, each looping how it opens. */
export function VariationsView({ onClose }: { onClose: () => void }) {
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
      setMessage(error instanceof Error ? error.message : "That did not work.");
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
    setMessage(`Exporting ${picked.length}…`);
    try {
      const files = await exportVersionsAsVideo(picked);
      setMessage(`Saved ${files.filter((file) => file.name.endsWith(".mp4")).map((file) => file.name).join(", ")}.`);
    } catch (error) {
      setMessage(`Export failed: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setExporting(false);
    }
  };

  return createPortal(
    <div role="dialog" aria-label="Variations" data-testid="variations-view" className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg select-none">
      <div className="mx-auto w-full max-w-[1800px] px-6 py-6">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 flex-1 text-2xl font-semibold">Variations</h1>
          {message && <span role="status" className="text-sm text-fg-2">{message}</span>}
          <Button type="button" data-testid="variations-export" disabled={exporting || !picked.length} onClick={() => void save()}>Export selected ({picked.length})</Button>
          <Button type="button" variant="ghost" onClick={onClose}>Back to editor</Button>
        </div>
        {set.versions.length < 2 && <p className="mb-4 text-sm text-fg-2">There is only the main cut. Ask your agent for variations: “Make four variations: a question hook, a bold-claim hook, faster pace, and bigger captions.”</p>}
        <ul className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }}>
          {set.versions.map((version) => {
            const isMain = version.id === set.mainId;
            return (
              <li key={version.id} data-testid="variation-card" data-version-id={version.id} className={`flex flex-col overflow-hidden rounded-lg border bg-bg-1 ${version.id === set.currentId ? "border-accent" : "border-border"}`}>
                <button type="button" aria-label={`Play ${version.name}`} onClick={() => play(version.id)} className="relative block w-full bg-black" style={{ height: "clamp(280px, 52vh, 620px)" }}>
                  <Opening version={version} />
                </button>
                <div className="flex flex-1 flex-col gap-1 p-3 text-xs">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" aria-label={`Export ${version.name}`} checked={chosen.includes(version.id)} onChange={(event) => setChosen((ids) => event.target.checked ? [...ids, version.id] : ids.filter((id) => id !== version.id))} />
                    <span className="min-w-0 flex-1 truncate" title={version.name}>{version.name}</span>
                    {isMain && <span className="text-xs text-accent">Main</span>}
                  </div>
                  <p data-testid="variation-difference" className="text-fg-2">{isMain ? `${versionLength(version.edits).toFixed(1)} s` : versionDifference(main, version) || (version.brief ? `Not changed yet. Asked for: ${version.brief}` : "Same as main")}</p>
                  <Working id={version.id} />
                  {deleting === version.id ? (
                    <div className="mt-auto pt-2">
                      <span className="mr-3">Delete this one?</span>
                      <button type="button" data-testid="variation-delete-confirm" className="mr-3 text-red-400" onClick={() => attempt(() => { removeVersion(version.id); setDeleting(""); })}>Delete</button>
                      <button type="button" onClick={() => setDeleting("")}>Keep it</button>
                    </div>
                  ) : (
                    <div className="mt-auto flex gap-3 pt-2 text-fg-2">
                      <button type="button" className="hover:text-fg" onClick={() => play(version.id)}>Play it all</button>
                      {!isMain && <button type="button" className="hover:text-fg" onClick={() => attempt(() => makeMainVersion(version.id))}>Make main</button>}
                      {!isMain && <button type="button" className="hover:text-fg" disabled={exporting} onClick={() => setDeleting(version.id)}>Delete</button>}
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
  return doing ? <p data-testid="variation-working" className="text-accent">{doing}</p> : null;
}

/** The first seconds, drawn once per edit and looped. */
function Opening({ version }: { version: CutVersion }) {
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
    {state !== "ready" && <span className="absolute inset-0 grid place-items-center text-xs text-fg-2">{state === "drawing" ? "Drawing…" : state}</span>}
  </>;
}
