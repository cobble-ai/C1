import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Palette, Plus, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { refineStyle } from "../../agent-bridge/style-cut";
import { useStyleStore, type NamedStyle } from "../../stores/style-store";
import { useProjectStore } from "../../stores/project-store";
import {
  BASIS_LABEL,
  describeStyle,
  HOOK_LABEL,
  KEY_LABEL,
  valueText,
  type StyleChange,
  type StyleKey,
  type StyleValues,
} from "../../services/style/style-profile";
import type { Analysis, Progress } from "../../services/style/style-analysis";

/** The person's style: made from their own videos, plain words, every value theirs to change. */

const field = "h-8 rounded-[6px] border border-border bg-bg px-2 text-[13px] text-fg outline-none focus:border-accent disabled:opacity-50";

const SELECTS: Partial<Record<StyleKey, Array<[string, string]>>> = {
  captionWeight: [["bold", "Bold"], ["regular", "Regular"]],
  captionEdge: [["shadow", "Soft shadow"], ["outline", "Outline"], ["box", "Dark box"]],
  captionPosition: [["bottom", "Bottom"], ["center", "Middle"], ["top", "Top"]],
  hook: Object.entries(HOOK_LABEL).map(([key, label]) => [key, label[0].toUpperCase() + label.slice(1)] as [string, string]),
};

const NUMBERS: Partial<Record<StyleKey, { step: number; unit: string; scale?: number }>> = {
  wordsPerCaption: { step: 1, unit: "words" },
  captionSize: { step: 0.5, unit: "% of the height" },
  pauseSeconds: { step: 0.05, unit: "seconds" },
  cutsPerMinute: { step: 0.5, unit: "a minute" },
  brollShare: { step: 5, unit: "% of the time", scale: 100 },
  overlaysPerMinute: { step: 0.5, unit: "a minute" },
};

const ROWS: StyleKey[] = ["wordsPerCaption", "captionWeight", "captionColor", "captionEdge", "captionSize", "captionPosition", "pauseSeconds", "cutsPerMinute", "hook", "brollShare", "overlaysPerMinute"];

function ValueRow({ style, name }: { style: NamedStyle; name: StyleKey }) {
  const t = useT();
  const value = style.values[name];
  const number = NUMBERS[name];
  const shown = typeof value === "number" ? String(Math.round(value * (number?.scale ?? 1) * 100) / 100) : typeof value === "string" ? value : "";
  const [draft, setDraft] = useState(shown);
  const [error, setError] = useState("");
  useEffect(() => { setDraft(shown); setError(""); }, [shown, style.id]);
  const commit = (raw: unknown) => {
    const result = useStyleStore.getState().setValues(style.id, { [name]: raw } as Partial<StyleValues>);
    setError("error" in result ? result.error : "");
  };
  const id = `style-${name}`;
  return (
    <div className="grid grid-cols-[148px_minmax(0,1fr)] items-start gap-x-2 gap-y-1 py-1">
      <label htmlFor={id} className="pt-1 text-[13px] text-fg">{KEY_LABEL[name]}</label>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          {SELECTS[name] ? (
            <select id={id} data-testid={id} className={field} value={String(value)} onChange={(event) => commit(event.target.value)}>
              {SELECTS[name]!.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          ) : name === "captionColor" ? (
            <>
              <input type="color" aria-label={t("Caption colour")} className="h-8 w-8 cursor-pointer rounded-[6px] border border-border bg-bg p-1" value={String(value)} onChange={(event) => commit(event.target.value)} />
              <input id={id} data-testid={id} className={`${field} w-24`} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => { if (draft !== shown) commit(draft); }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
            </>
          ) : (
            <>
              <input
                id={id}
                data-testid={id}
                type="number"
                inputMode="decimal"
                step={number?.step}
                className={`${field} w-20`}
                placeholder={value === null ? (name === "overlaysPerMinute" ? t("not detected") : t("not worked out")) : undefined}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => { if (draft !== shown) commit(draft === "" ? null : Number(draft) / (number?.scale ?? 1)); }}
                onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
              />
              <span className="text-[12px] text-fg-2">{number?.unit}</span>
            </>
          )}
          <span data-testid={`${id}-basis`} className="text-[12px] text-fg-2">{BASIS_LABEL[style.basis[name]]}</span>
        </div>
        {error && <p role="alert" className="pt-1 text-[12px] text-red-400">{error}</p>}
      </div>
    </div>
  );
}

function StyleView({ onClose }: { onClose: () => void }) {
  const t = useT();
  const styles = useStyleStore((state) => state.styles);
  const activeId = useStyleStore((state) => state.activeId);
  const [chosenId, setChosenId] = useState(activeId ?? styles[0]?.id ?? "");
  const style = styles.find((item) => item.id === chosenId) ?? styles[0];
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [message, setMessage] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [changes, setChanges] = useState<StyleChange[] | null>(null);
  const [nameDraft, setNameDraft] = useState(style?.name ?? "");
  const abort = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => setNameDraft(style?.name ?? ""), [style?.id, style?.name]);
  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    // The editor's shortcuts stay off while this is open: typing in a field must not edit the cut.
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  const find = async () => {
    if (!files.length) return;
    abort.current = new AbortController();
    setMessage("");
    setNotes([]);
    setChanges(null);
    try {
      const { analyseVideos } = await import("../../services/style/style-analysis");
      const analysis: Analysis = await analyseVideos(files, { signal: abort.current.signal, onProgress: setProgress });
      const made = useStyleStore.getState().create(`My style`, analysis.values, analysis.basis, analysis.sources);
      setChosenId(made.id);
      setNotes(analysis.notes);
      setMessage(`Found your style in ${analysis.sources.length} ${analysis.sources.length === 1 ? "video" : "videos"}. Check each value below and change what is not right.`);
      setFiles([]);
    } catch (error) {
      setMessage(error instanceof Error && error.name === "AbortError" ? "Stopped." : `That did not work: ${error instanceof Error ? error.message : "unknown error"}`);
    } finally {
      setProgress(null);
    }
  };

  const refine = () => {
    if (!style) return;
    const result = refineStyle(style);
    if ("error" in result) { setMessage(result.error); setChanges(null); return; }
    setChanges(result.changes);
    setMessage(result.changes.length ? "Your style now follows these edits." : "You have not changed anything by hand since the first cut.");
  };

  const rename = useCallback(() => {
    if (!style || nameDraft.trim() === style.name) return;
    const result = useStyleStore.getState().rename(style.id, nameDraft);
    if ("error" in result) setMessage(result.error);
  }, [style, nameDraft]);

  const projectName = useProjectStore((state) => state.project.name);

  return createPortal(
    <div className="fixed inset-0 z-[55] flex items-start justify-center overflow-y-auto bg-black/60 p-4 select-none" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={t("Style")} data-testid="style-view" className="w-full max-w-[600px] rounded-[10px] border border-border bg-bg-1 p-4 text-fg shadow-xl">
        <div className="mb-2 flex items-center gap-2">
          <Palette size={20} aria-hidden />
          <h1 className="min-w-0 flex-1 text-[20px] font-semibold">{t("Style")}</h1>
          <button type="button" aria-label={t("Close")} className="grid h-8 w-8 place-items-center rounded-[6px] text-fg-2 hover:text-fg" onClick={onClose}><X size={16} /></button>
        </div>
        <p className="mb-4 text-[13px] text-fg-2">{projectName
            ? t("Add one to three videos you have already made. Cobble works out how you cut, then your agent uses it for the first cut of {project}. Nothing leaves this computer.", { project: projectName })
            : t("Add one to three videos you have already made. Cobble works out how you cut, then your agent uses it for the first cut of this project. Nothing leaves this computer.")}</p>

        <section aria-label={t("Your videos")} className="mb-4 rounded-[10px] border border-border p-2">
          <input ref={picker} data-testid="style-files" type="file" accept="video/*" multiple className="sr-only" onChange={(event) => { setFiles(Array.from(event.target.files ?? []).slice(0, 3)); event.target.value = ""; }} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="ghost" disabled={!!progress} onClick={() => picker.current?.click()}>{t("Choose videos")}</Button>
            <span className="min-w-0 flex-1 truncate text-[13px] text-fg-2">{files.length ? files.map((file) => file.name).join(", ") : t("Up to three, from your computer")}</span>
            <Button type="button" data-testid="find-my-style" disabled={!files.length || !!progress} onClick={() => void find()}><Sparkles size={16} className="mr-1" aria-hidden />{t("Find my style")}</Button>
          </div>
          {progress && (
            <p role="status" data-testid="style-progress" className="pt-2 text-[12px] text-fg-2">
              {t("Video {video} of {videos}: {step}… {percent}%", { video: progress.video, videos: progress.videos, step: progress.step, percent: Math.round(progress.fraction * 100) })}{" "}
              <button type="button" className="text-accent" onClick={() => abort.current?.abort()}>{t("Stop")}</button>
            </p>
          )}
        </section>

        {message && <p role="status" data-testid="style-message" className="mb-2 text-[13px] text-fg">{message}</p>}

        {style ? (
          <section aria-label={t("Saved style")} className="mb-2">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <select aria-label={t("Saved styles")} data-testid="style-select" className={`${field} min-w-0 flex-1`} value={style.id} onChange={(event) => { setChosenId(event.target.value); setChanges(null); }}>
                {styles.map((item) => <option key={item.id} value={item.id}>{item.name}{item.id === activeId ? ` ${t("(used for first cuts)")}` : ""}</option>)}
              </select>
              <button type="button" aria-label={t("New style")} title={t("New style")} className="grid h-8 w-8 place-items-center rounded-[6px] border border-border text-fg-2 hover:text-fg" onClick={() => setChosenId(useStyleStore.getState().create("My style").id)}><Plus size={16} /></button>
              <button type="button" aria-label={t("Delete style")} title={t("Delete style")} className="grid h-8 w-8 place-items-center rounded-[6px] border border-border text-fg-2 hover:text-red-400" onClick={() => { useStyleStore.getState().remove(style.id); setChosenId(""); }}><Trash2 size={16} /></button>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <input aria-label={t("Style name")} data-testid="style-name" className={`${field} min-w-0 flex-1`} value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} onBlur={rename} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
              <label className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" data-testid="style-active" checked={style.id === activeId} onChange={(event) => useStyleStore.getState().setActive(event.target.checked ? style.id : null)} />
                {t("Use for first cuts")}
              </label>
            </div>
            <p className="mb-2 text-[12px] text-fg-2">{style.sources.length ? t("Worked out from {sources}.", { sources: style.sources.join(", ") }) : t("Made by hand.")}</p>
            <ul data-testid="style-words" className="mb-2 list-disc space-y-1 pl-4 text-[13px]">
              {describeStyle(style.values).map((line) => <li key={line}>{line}</li>)}
            </ul>
            <div className="rounded-[10px] border border-border p-2">
              {ROWS.map((name) => <ValueRow key={name} style={style} name={name} />)}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button type="button" data-testid="refine-style" variant="ghost" onClick={refine}><RefreshCw size={16} className="mr-1" aria-hidden />{t("Refine my style")}</Button>
              <span className="text-[12px] text-fg-2">{t("Uses what you changed by hand since the first cut.")}</span>
            </div>
            {changes && changes.length > 0 && (
              <ul data-testid="style-changes" className="mt-2 list-disc space-y-1 pl-4 text-[13px]">
                {changes.map((change) => <li key={change.key}>{t("{setting}: {from} became {to}", { setting: KEY_LABEL[change.key], from: valueText(change.key, change.from as never), to: valueText(change.key, change.to) })}</li>)}
              </ul>
            )}
          </section>
        ) : (
          <p className="mb-2 text-[13px] text-fg-2">{t("No style is saved yet.")}{" "}
            <button type="button" className="text-accent" onClick={() => setChosenId(useStyleStore.getState().create("My style").id)}>{t("Start one by hand")}</button>
          </p>
        )}

        {notes.length > 0 && (
          <section aria-label={t("What was measured")} className="mt-2 rounded-[10px] border border-border p-2">
            <h2 className="mb-1 text-[13px] font-medium">{t("What was measured, and what was not")}</h2>
            <ul data-testid="style-notes" className="list-disc space-y-1 pl-4 text-[12px] text-fg-2">
              {notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          </section>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The Style view: opened by its button in the top bar. */
export function StyleHost() {
  const [open, setOpen] = useState(false);
  const projectId = useProjectStore((state) => state.project.id);
  useEffect(() => setOpen(false), [projectId]);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("cobble:style", show);
    return () => window.removeEventListener("cobble:style", show);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  return open ? <StyleView onClose={close} /> : null;
}
