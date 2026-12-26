/**
 * This cut beside the person's last finished video (prompt 27): both play from the same moment, with the numbers
 * Check the cut measures. The left one is the editor's own preview, so it is always the cut as it is now.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { Pause, Play, X } from "lucide-react";
import { cutShape, momentText, type CutShape } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { readCut } from "../../../cut-review/cut-shape";
import { lastVideoBefore, type KeptVideo } from "../../../services/last-video";
import { useProjectStore } from "../../../stores/project-store";
import { useTimelineStore } from "../../../stores/timeline-store";
import { getPreviewCanvas } from "../../editor/scopes/preview-canvas-registry";
import type { T } from "./check-words";

/** Open from anywhere (a Compare view is on another screen: the editor shows it once it is there). `quiet` mutes the cut. */
export const useBeside = create<{ open: boolean; quiet: boolean; show: () => void; hide: () => void; setQuiet: (quiet: boolean) => void }>((set) => ({
  open: false, quiet: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false, quiet: false }),
  setQuiet: (quiet) => set({ quiet }),
}));

/** The same rows as "Theirs and Yours", for two of the person's own videos. */
export function shapeRows(t: T, a: Partial<CutShape>, b: Partial<CutShape>): Array<[string, string, string]> {
  const secs = (value: number | null | undefined) => (value === null || value === undefined ? "–" : `${value} s`);
  const share = (value: number | null | undefined) => (value === null || value === undefined ? "–" : `${Math.round(value * 100)}%`);
  const plain = (value: number | null | undefined) => String(value ?? "–");
  const moment = (value: number | null | undefined) => (value === null || value === undefined ? "–" : momentText(value));
  const row = (name: string, read: (shape: Partial<CutShape>) => string): [string, string, string] => [name, read(a), read(b)];
  return [
    row(t("Length"), (s) => moment(s.seconds)),
    row(t("Hook ends"), (s) => secs(s.hook)),
    row(t("First cut"), (s) => secs(s.firstCut)),
    row(t("Average shot"), (s) => secs(s.shot)),
    row(t("Words a second"), (s) => plain(s.wordsPerSecond)),
    row(t("Payoff lands"), (s) => moment(s.payoffAt)),
    row(t("B-roll"), (s) => share(s.broll)),
    row(t("Caption words at once"), (s) => plain(s.captionWords)),
  ];
}

function Player({ onClose }: { onClose: () => void }) {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const [last, setLast] = useState<KeptVideo | null | undefined>(undefined);
  const [problem, setProblem] = useState(false);
  const [at, setAt] = useState(() => useTimelineStore.getState().playheadPosition);
  const playing = useTimelineStore((s) => s.playbackState === "playing");
  const [hear, setHear] = useState<"this" | "last">("this");
  const video = useRef<HTMLVideoElement>(null);
  const mirror = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const mine = useMemo(() => cutShape(readCut(project)), [project]);
  const url = useMemo(() => (last ? URL.createObjectURL(last.file) : ""), [last]);
  const lastSeconds = last?.seconds ?? 0;
  const total = Math.max(mine.seconds, lastSeconds, 0.1);
  const close = useRef(onClose);
  close.current = onClose;
  // The slider and the clock below read the newest moment without setting up again.
  const wanted = useRef(at);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => { let live = true; void lastVideoBefore(project.id).then((found) => { if (live) setLast((now) => now ?? found); }); return () => { live = false; }; }, [project.id]);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); close.current(); return; }
      if (event.key !== "Tab" || !dialog.current) return;
      const stops = [...dialog.current.querySelectorAll<HTMLElement>("button:not(:disabled), input, summary")];
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
      const inside = dialog.current.contains(document.activeElement) && document.activeElement !== dialog.current;
      if (stops.length && (!inside || document.activeElement === edge)) { event.preventDefault(); (event.shiftKey ? stops[stops.length - 1] : stops[0]).focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); useTimelineStore.getState().pause(); if (opener?.isConnected) opener.focus(); };
  }, []);

  // One clock: the editor's playhead. The other video follows it, and is put right when it drifts.
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const { playheadPosition, playbackState } = useTimelineStore.getState();
      const source = getPreviewCanvas();
      const target = mirror.current;
      if (source && target && source.width > 1) {
        if (target.width !== source.width || target.height !== source.height) { target.width = source.width; target.height = source.height; }
        target.getContext("2d")?.drawImage(source, 0, 0);
      }
      const other = video.current;
      if (other && other.readyState > 0) {
        const goal = Math.min(playheadPosition, Math.max(0, other.duration - 0.05));
        const live = playbackState === "playing" && playheadPosition < other.duration;
        if (live && other.paused) { other.currentTime = goal; void other.play().catch(() => undefined); }
        if (!live && !other.paused) other.pause();
        const drift = Math.abs(other.currentTime - goal);
        if (!other.seeking && drift > (live ? 0.12 : 0.03)) other.currentTime = goal;
        other.dataset.drift = drift.toFixed(3);
      }
      if (Math.abs(playheadPosition - wanted.current) > 0.05) { wanted.current = playheadPosition; setAt(playheadPosition); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => { useBeside.getState().setQuiet(hear === "last"); }, [hear]);

  const toggle = () => {
    const timeline = useTimelineStore.getState();
    if (playing) { timeline.pause(); return; }
    if (timeline.playheadPosition >= mine.seconds - 0.1) timeline.seekTo(0);
    timeline.play();
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setProblem(false);
    const seconds = await new Promise<number>((resolve) => {
      const probe = document.createElement("video");
      const source = URL.createObjectURL(file);
      const done = (value: number) => { URL.revokeObjectURL(source); resolve(value); };
      probe.onloadedmetadata = () => done(probe.duration);
      probe.onerror = () => done(0);
      probe.src = source;
    });
    if (!(seconds > 0) || !Number.isFinite(seconds)) { setProblem(true); return; }
    setLast({ projectId: "", name: file.name, at: Date.now(), seconds, file });
  };
  const shape = `${project.settings.width} / ${project.settings.height}`;
  return createPortal(
    <div className="cb-beside-back" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="beside-title" className="cb-beside" data-testid="beside-last">
        <header>
          <h2 id="beside-title">{t("Beside your last video")}</h2>
          <button type="button" className="cb-check-close" aria-label={t("Close")} title={t("Close")} onClick={onClose}><X aria-hidden /></button>
        </header>
        <div className="cb-beside-pair">
          <figure><canvas ref={mirror} style={{ aspectRatio: shape }} role="img" aria-label={t("This cut")} data-testid="beside-this" /><figcaption><b>{t("This cut")}</b></figcaption></figure>
          <figure>
            {last ? <video ref={video} src={url} playsInline preload="auto" muted={hear !== "last"} data-testid="beside-other" aria-label={last.name} />
              : <div className="cb-beside-none" style={{ aspectRatio: shape }}>{last === null ? <p>{t("No finished video is kept on this computer yet. The next one you export will be. Or choose a file.")}</p> : null}</div>}
            <figcaption><b>{t("Your last video")}</b>{last ? <span>{last.name}</span> : null}
              <label className="cb-btn cb-beside-file">{last ? t("Choose another file") : t("Choose a file")}<input type="file" accept="video/*" data-testid="beside-file" onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = ""; }} /></label>
              {problem ? <span role="alert">{t("That file doesn't play here. Choose an MP4.")}</span> : null}
            </figcaption>
          </figure>
        </div>
        <div className="cb-beside-play">
          <button type="button" className="cb-btn cb-check-main" data-testid="beside-play" onClick={toggle}>{playing ? <><Pause aria-hidden /> {t("Pause")}</> : <><Play aria-hidden /> {last ? t("Play both") : t("Play")}</>}</button>
          <input className="cb-range" type="range" min={0} max={total} step={0.05} value={Math.min(at, total)} aria-label={t("Moment")} data-testid="beside-seek" onChange={(event) => { const next = Number(event.target.value); wanted.current = next; setAt(next); useTimelineStore.getState().seekTo(next); }} />
          <span className="cb-num">{momentText(at)}</span>
        </div>
        {last ? (
          <div role="radiogroup" aria-label={t("Hear")} className="cb-compared-close">
            <span>{t("Hear")}</span>
            {(["this", "last"] as const).map((which) => <button key={which} type="button" role="radio" aria-checked={hear === which} className="cb-pv-chip" onClick={() => setHear(which)}>{which === "this" ? t("This one") : t("The last one")}</button>)}
          </div>
        ) : null}
        {last ? (
          <table className="cb-numbers" data-testid="beside-numbers">
            <thead className="sr-only"><tr><th /><th scope="col">{t("This cut")}</th><th scope="col">{t("Your last video")}</th></tr></thead>
            <tbody>{shapeRows(t, mine, last.shape ?? { seconds: last.seconds }).map(([name, a, b]) => <tr key={name}><th scope="row">{name}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
          </table>
        ) : null}
        {last && !last.shape ? <p className="cb-check-info">{t("Only its length is known: it came from outside Cobble.")}</p> : null}
      </div>
    </div>,
    document.body,
  );
}

export function BesideLastHost() {
  const open = useBeside((s) => s.open);
  const loaded = useProjectStore((s) => s.hasOpenProject);
  return open && loaded ? <Player onClose={() => useBeside.getState().hide()} /> : null;
}
