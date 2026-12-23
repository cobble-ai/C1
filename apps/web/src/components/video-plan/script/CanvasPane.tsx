/**
 * A canvas in the script dock (prompt 22): its title (rename in place), its own undo and redo, and Duplicate, Delete,
 * Print or PDF, PNG and Save as my template. The page itself runs in the sandbox (canvas-frame.ts).
 */
import { useEffect, useRef, useState } from "react";
import { Copy, Download, Printer, Redo2, Save, Trash2, Undo2 } from "lucide-react";
import type { PlanCanvas } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { mountCanvasFrame, lookAtCanvas, type CanvasFrameHandle } from "../../../video-plan/canvas/canvas-frame";
import {
  canRedoCanvas,
  canUndoCanvas,
  deleteCanvas,
  duplicateCanvas,
  redoCanvas,
  restoreDeleted,
  saveAsMyTemplate,
  undoCanvas,
  updateCanvas,
  useCanvases,
  useCanvasSteps,
} from "../../../video-plan/canvas/canvas-store";
import { useScriptView } from "../../../video-plan/script-view-store";

const fileName = (title: string, ext: string) => `${title.replace(/[^\w\- ]+/g, "").trim() || "view"}.${ext}`;

function download(url: string, name: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Prints the canvas's own picture from a page of ours (a canvas cannot open a print dialog). Save as PDF is in it. */
function printPicture(png: string, title: string) {
  const frame = document.createElement("iframe");
  Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><title></title><style>@page{margin:12mm}html,body{margin:0}img{width:100%;height:auto;display:block}</style><img alt="">`);
  doc.close();
  doc.title = title;
  const img = doc.querySelector("img")!;
  img.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    window.setTimeout(() => frame.remove(), 1000);
  };
  img.src = png;
}

export function CanvasPane({ canvas }: { canvas: PlanCanvas }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<CanvasFrameHandle | null>(null);
  const [blocked, setBlocked] = useState("");
  const [note, setNote] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(canvas.title);
  useCanvasSteps((s) => s.v);

  useEffect(() => {
    if (!box.current) return;
    setBlocked("");
    const handle = mountCanvasFrame(box.current, canvas, { onBlocked: (why) => setBlocked(why) });
    frame.current = handle;
    return () => { handle.destroy(); frame.current = null; };
    // A new page (custom canvas edited, undo) loads again; a title change does not.
  }, [canvas.id, canvas.html, canvas.template]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setTitle(canvas.title), [canvas.title]);

  const say = (words: string) => { setNote(words); window.setTimeout(() => setNote((was) => (was === words ? "" : was)), 4000); };
  const picture = async () => (await lookAtCanvas(canvas)).png;

  return (
    <section className="cb-canvas" data-testid="canvas-pane" data-canvas-id={canvas.id} aria-label={canvas.title}>
      <div className="cb-canvas-bar">
        {renaming ? (
          <input className="cb-canvas-title-input" data-testid="canvas-title-input" aria-label={t("View name")} value={title} autoFocus
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { updateCanvas(canvas.id, { title }); setRenaming(false); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setTitle(canvas.title); setRenaming(false); } }} />
        ) : (
          <button type="button" className="cb-canvas-title" data-testid="canvas-title" title={t("Rename")} onClick={() => setRenaming(true)}>{canvas.title}</button>
        )}
        <span className="cb-sp" />
        <button type="button" className="cb-s2-icon" data-testid="canvas-undo" aria-label={t("Undo in this view")} title={t("Undo in this view")} disabled={!canUndoCanvas(canvas.id)} onClick={() => undoCanvas(canvas.id)}><Undo2 aria-hidden /></button>
        <button type="button" className="cb-s2-icon" data-testid="canvas-redo" aria-label={t("Redo in this view")} title={t("Redo in this view")} disabled={!canRedoCanvas(canvas.id)} onClick={() => redoCanvas(canvas.id)}><Redo2 aria-hidden /></button>
        <button type="button" className="cb-s2-icon" data-testid="canvas-print" aria-label={t("Print or save as PDF")} title={t("Print or save as PDF")}
          onClick={() => void picture().then((png) => printPicture(png, canvas.title), () => say(t("This view could not be drawn. Try again.")))}><Printer aria-hidden /></button>
        <button type="button" className="cb-s2-icon" data-testid="canvas-png" aria-label={t("Save as PNG")} title={t("Save as PNG")}
          onClick={() => void picture().then((png) => download(png, fileName(canvas.title, "png")), () => say(t("This view could not be drawn. Try again.")))}><Download aria-hidden /></button>
        <button type="button" className="cb-s2-icon" data-testid="canvas-save-template" aria-label={t("Save as my template")} title={t("Save as my template")}
          onClick={() => { const saved = saveAsMyTemplate(canvas.id); say("error" in saved ? saved.error : t("Saved. It's in Make a view… for your next videos.")); }}><Save aria-hidden /></button>
        <button type="button" className="cb-s2-icon" data-testid="canvas-duplicate" aria-label={t("Duplicate")} title={t("Duplicate")} onClick={() => duplicateCanvas(canvas.id)}><Copy aria-hidden /></button>
        <button type="button" className="cb-s2-icon" data-testid="canvas-delete" aria-label={t("Delete this view")} title={t("Delete this view")} onClick={() => deleteCanvas(canvas.id)}><Trash2 aria-hidden /></button>
      </div>
      {note && <p className="cb-canvas-note" role="status" data-testid="canvas-note">{note}</p>}
      {blocked ? <p className="cb-canvas-blocked" role="alert" data-testid="canvas-blocked">{t(blocked)}</p> : null}
      <div className="cb-canvas-box" ref={box} hidden={Boolean(blocked)} />
    </section>
  );
}

/** Shown in the dock after a view is deleted, with its Undo. */
export function DeletedCanvasNote() {
  const t = useT();
  return (
    <p className="cb-canvas-note" role="status" data-testid="canvas-deleted">
      {t("View deleted.")} <button type="button" className="cb-link" data-testid="canvas-restore" onClick={() => restoreDeleted()}>{t("Undo")}</button>
    </p>
  );
}

/** The canvas the dock should show, or none (it was deleted, or is from another video). */
export function useOpenCanvas(): PlanCanvas | undefined {
  const tab = useScriptView((s) => s.tab);
  const id = useScriptView((s) => s.canvasId);
  const canvases = useCanvases();
  return tab === "canvas" ? canvases.find((c) => c.id === id) : undefined;
}
