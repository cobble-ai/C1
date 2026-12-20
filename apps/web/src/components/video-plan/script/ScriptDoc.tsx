import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countWords, lineLabels, type LayoutId, type PlanLine, type PlanRole, type ScriptWarning, type SpeakingRate } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import {
  acceptSuggestion, createFirstLine, insertBelow, moveLine, removeLine, setLineLayout, setLineNote, setLineText, setRole,
} from "../../../video-plan/script-actions";
import { flushAll, useScriptUi } from "../../../video-plan/script-store";
import { ScriptRow, type RowFocus, type RowHandlers } from "./ScriptRow";

export interface DocApi {
  /** Put the cursor in a line (from a warning). */
  focusLine: (lineId: string) => void;
}

interface Props {
  lines: readonly PlanLine[];
  warnings: readonly ScriptWarning[];
  /** The screen asks for a suggestion when the person has paused on a line. */
  onPause: (lineId: string) => void;
  apiRef: React.MutableRefObject<DocApi | null>;
  /** A gap chip was clicked. */
  onGap: (lineId: string, gapId: string) => void;
  /** The fix link under a check note; absent when no agent can make it. */
  onFix?: (line: PlanLine, warning: ScriptWarning) => void;
  rate: SpeakingRate;
  /** Doc view: notes go in the margin. */
  notesInMargin?: boolean;
}

/** Cmd or Ctrl + Z undoes, with Shift (or Ctrl + Y) redoes: the project's history, so plan and timeline share it. */
function historyKey(event: React.KeyboardEvent): "undo" | "redo" | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y") return "redo";
  return null;
}

export function ScriptDoc({ lines, warnings, onPause, apiRef, onGap, onFix, rate, notesInMargin }: Props) {
  const t = useT();
  const suggestion = useScriptUi((s) => s.suggestion);
  const [focus, setFocus] = useState<RowFocus | null>(null);
  const focusCount = useRef(0);
  const rows = useRef(new Map<string, HTMLLIElement>());
  const [drag, setDrag] = useState<{ id: string; drop: number } | null>(null);
  const [announce, setAnnounce] = useState("");
  const labels = useMemo(() => lineLabels(lines), [lines]);
  const linesRef = useRef(lines);
  linesRef.current = lines;

  const ask = useCallback((id: string, where?: RowFocus["where"]) => setFocus({ id, n: ++focusCount.current, where }), []);
  useEffect(() => {
    apiRef.current = { focusLine: (id) => ask(id, "end") };
    return () => { apiRef.current = null; };
  }, [apiRef, ask]);

  const dragStart = useCallback((event: React.PointerEvent, id: string) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const order = () => linesRef.current.map((l) => l.id).filter((x) => x !== id);
    const dropAt = (y: number) => {
      const ids = order();
      for (let i = 0; i < ids.length; i++) {
        const box = rows.current.get(ids[i])?.getBoundingClientRect();
        if (box && y < box.top + box.height / 2) return i;
      }
      return ids.length;
    };
    const from = linesRef.current.findIndex((l) => l.id === id);
    let drop = from;
    setDrag({ id, drop });
    const move = (e: PointerEvent) => { drop = dropAt(e.clientY); setDrag({ id, drop }); };
    const finish = (commit: boolean) => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      setDrag(null);
      if (commit && drop !== from) void moveLine(id, drop);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    // Esc puts the line back where it was.
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); finish(false); } };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }, []);

  const handlers: RowHandlers = useMemo(() => ({
    commitText: (id, text) => setLineText(id, text),
    enter: (id, draft) => { void insertBelow(id, draft).then((next) => next && ask(next, "start")); },
    backspaceEmpty: (id) => { void removeLine(id).then((prev) => prev && ask(prev, "end")); },
    move: (id, delta) => {
      const all = linesRef.current;
      const index = all.findIndex((l) => l.id === id);
      const to = index + delta;
      if (to < 0 || to >= all.length) return;
      const name = lineLabels(all)[index];
      void moveLine(id, to).then(() => setAnnounce(t("Moved {label} to place {n} of {count}.", { label: name === "Hook" ? t("the hook") : name === "End" ? t("the end") : t("line {n}", { n: name }), n: String(to + 1), count: String(all.length) })));
    },
    neighbour: (id, delta) => {
      const next = linesRef.current[linesRef.current.findIndex((l) => l.id === id) + delta];
      if (next) ask(next.id, delta < 0 ? "end" : "start");
    },
    layout: (id, layout: LayoutId) => void setLineLayout(id, layout),
    note: (id, note) => void setLineNote(id, note),
    role: (id, role: PlanRole) => void setRole(id, role),
    slashShot: (id, layout) => { void setLineLayout(id, layout).then(() => ask(id, "note")); },
    acceptSuggestion: (id, text) => {
      useScriptUi.getState().setSuggestion(null);
      void acceptSuggestion(id, text).then(() => ask(id, "end"));
    },
    skipSuggestion: () => useScriptUi.getState().setSuggestion(null),
    dragStart,
    paused: onPause,
    gap: onGap,
    fix: onFix,
  }), [ask, dragStart, onPause, onGap, onFix, t]);

  const onKeyDownCapture = async (event: React.KeyboardEvent) => {
    const kind = historyKey(event);
    if (!kind) return;
    event.preventDefault();
    event.stopPropagation();
    // Settle what is being typed first, so undo takes back the last change, not the one before it.
    await flushAll();
    const store = useProjectStore.getState();
    await (kind === "undo" ? store.undo() : store.redo());
  };

  if (lines.length === 0) {
    // No plan yet: one empty row. The plan is made when the first words are typed.
    return (
      <div onKeyDownCapture={onKeyDownCapture}>
        <ul className="cb-script-rows">
          <li className="cb-script-row" data-testid="script-row-empty">
            <div className="cb-script-lead"><span className="cb-script-label">{t("Hook")}</span></div>
            <textarea
              className="cb-script-text"
              data-testid="script-text"
              rows={1}
              autoFocus
              aria-label={t("The first line of your script")}
              placeholder={t("The first thing you say")}
              onKeyDown={(event) => event.stopPropagation()}
              onChange={(event) => { const value = event.target.value; if (value.trim()) void createFirstLine(value).then((id) => ask(id, "end")); }}
            />
          </li>
        </ul>
      </div>
    );
  }

  const remaining = lines.filter((l) => l.id !== drag?.id);
  const dropBeforeId = drag ? remaining[drag.drop]?.id : undefined;
  return (
    <div onKeyDownCapture={onKeyDownCapture}>
      <p className="sr-only" role="status" data-testid="script-announce">{announce}</p>
      <ul className="cb-script-rows" data-testid="script-rows">
        {lines.map((line, index) => (
          <ScriptRow
            key={line.id}
            line={line}
            label={labels[index]}
            warnings={warnings.filter((w) => w.lineId === line.id)}
            suggestion={suggestion}
            focus={focus}
            dragging={drag?.id === line.id}
            dropBefore={dropBeforeId === line.id}
            handlers={handlers}
            seconds={countWords(line.text) / rate.wordsPerSecond}
            notesInMargin={notesInMargin}
            rowRef={(el) => { if (el) rows.current.set(line.id, el); else rows.current.delete(line.id); }}
          />
        ))}
        <li className="cb-script-end" aria-hidden data-drop={drag && !dropBeforeId ? "true" : undefined} />
      </ul>
    </div>
  );
}
