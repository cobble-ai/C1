import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, GripVertical } from "lucide-react";
import { LAYOUT_IDS, LAYOUT_NAMES, type LayoutId, type PlanLine, type PlanRole, type ScriptWarning } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { registerFlusher, TYPING_QUIET_MS, useScriptUi, type LineSuggestion } from "../../../video-plan/script-store";
import { LayoutIcon } from "./LayoutIcon";

export interface RowFocus {
  id: string;
  /** Changes every time focus is asked for, so asking twice for the same line works. */
  n: number;
  where?: "start" | "end" | "note";
}

export interface RowHandlers {
  commitText: (lineId: string, text: string) => Promise<void>;
  enter: (lineId: string, draft: string) => void;
  backspaceEmpty: (lineId: string) => void;
  move: (lineId: string, delta: -1 | 1) => void;
  neighbour: (lineId: string, delta: -1 | 1) => void;
  layout: (lineId: string, layout: LayoutId) => void;
  note: (lineId: string, note: string) => void;
  role: (lineId: string, role: PlanRole) => void;
  slashShot: (lineId: string, layout: LayoutId) => void;
  acceptSuggestion: (lineId: string, text: string) => void;
  skipSuggestion: () => void;
  dragStart: (event: React.PointerEvent, lineId: string) => void;
  paused: (lineId: string) => void;
}

interface Props {
  line: PlanLine;
  label: string;
  warnings: readonly ScriptWarning[];
  suggestion: LineSuggestion | null;
  focus: RowFocus | null;
  dragging: boolean;
  dropBefore: boolean;
  handlers: RowHandlers;
  rowRef: (el: HTMLLIElement | null) => void;
}

const SLASH_ITEMS = ["Hook", "Line", "End", "B-roll note", "Screen note"] as const;
type SlashItem = (typeof SLASH_ITEMS)[number];

const COMMIT_AFTER_MS = 600;

export function ScriptRow({ line, label, warnings, suggestion, focus, dragging, dropBefore, handlers, rowRef }: Props) {
  const t = useT();
  const text = useRef<HTMLTextAreaElement>(null);
  const note = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(line.text);
  const draftRef = useRef(line.text);
  const dirty = useRef(false);
  const commitTimer = useRef<number | undefined>(undefined);
  const pauseTimer = useRef<number | undefined>(undefined);
  const [slash, setSlash] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);

  // The line changed from outside (undo, the agent): show it, unless the person has typed here since.
  useEffect(() => {
    if (!dirty.current) {
      setDraft(line.text);
      draftRef.current = line.text;
    }
  }, [line.text]);

  useLayoutEffect(() => {
    const el = text.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(44, el.scrollHeight + 2)}px`;
  }, [draft]);

  const flush = useCallback(async () => {
    window.clearTimeout(commitTimer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const value = draftRef.current;
    if (value === "/") return;
    await handlers.commitText(line.id, value);
  }, [handlers, line.id]);

  useEffect(() => () => window.clearTimeout(commitTimer.current), []);
  useEffect(() => registerFlusher(flush), [flush]);

  // A pause of about 1.5 seconds on a line the person has settled in: the screen may ask for a suggestion.
  useEffect(() => {
    window.clearTimeout(pauseTimer.current);
    if (!focused || !draft.trim() || dirty.current) return;
    pauseTimer.current = window.setTimeout(() => handlers.paused(line.id), TYPING_QUIET_MS);
    return () => window.clearTimeout(pauseTimer.current);
  }, [focused, draft, handlers, line.id, line.text]);

  useEffect(() => {
    if (!focus || focus.id !== line.id) return;
    const target = focus.where === "note" ? note.current : text.current;
    target?.focus();
    if (target === text.current && text.current) {
      const at = focus.where === "start" ? 0 : text.current.value.length;
      text.current.setSelectionRange(at, at);
    }
  }, [focus, line.id]);

  const onChange = (value: string) => {
    setDraft(value);
    draftRef.current = value;
    dirty.current = true;
    useScriptUi.getState().noteTyping(line.id);
    window.clearTimeout(commitTimer.current);
    setSlash(value === "/" ? 0 : null);
    if (value !== "/") commitTimer.current = window.setTimeout(() => void flush(), COMMIT_AFTER_MS);
  };

  const chooseSlash = async (item: SlashItem) => {
    setSlash(null);
    setDraft("");
    draftRef.current = "";
    dirty.current = false;
    if (item === "Hook") handlers.role(line.id, "hook");
    else if (item === "Line") handlers.role(line.id, "line");
    else if (item === "End") handlers.role(line.id, "end");
    else handlers.slashShot(line.id, item === "B-roll note" ? "broll-over-voice" : "screen-only");
  };

  const slashItems = SLASH_ITEMS;
  const mine = suggestion?.lineId === line.id ? suggestion : null;

  const onKeyDown = async (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Typing in a line must not reach the editor's shortcuts.
    event.stopPropagation();
    if (slash !== null) {
      if (event.key === "ArrowDown") { event.preventDefault(); setSlash((slash + 1) % slashItems.length); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); setSlash((slash + slashItems.length - 1) % slashItems.length); return; }
      if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); void chooseSlash(slashItems[slash]); return; }
      if (event.key === "Escape") { event.preventDefault(); setSlash(null); return; }
    }
    if (mine && event.key === "Tab" && !event.shiftKey) {
      event.preventDefault();
      dirty.current = false;
      window.clearTimeout(commitTimer.current);
      handlers.acceptSuggestion(line.id, mine.text);
      return;
    }
    if (mine && event.key === "Escape") {
      event.preventDefault();
      handlers.skipSuggestion();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      dirty.current = false;
      window.clearTimeout(commitTimer.current);
      handlers.enter(line.id, draftRef.current);
      return;
    }
    if (event.key === "Backspace" && draftRef.current === "" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      handlers.backspaceEmpty(line.id);
      return;
    }
    const el = event.currentTarget;
    if (event.key === "ArrowUp" && el.selectionStart === 0 && el.selectionEnd === 0) { event.preventDefault(); await flush(); handlers.neighbour(line.id, -1); }
    if (event.key === "ArrowDown" && el.selectionStart === el.value.length) { event.preventDefault(); await flush(); handlers.neighbour(line.id, 1); }
  };

  const labelText = label === "Hook" ? t("Hook") : label === "End" ? t("End") : label;

  return (
    <li
      ref={rowRef}
      className="cb-script-row"
      data-testid="script-row"
      data-line-id={line.id}
      data-role={line.role}
      data-warn={warnings.length ? "true" : undefined}
      data-dragging={dragging || undefined}
      data-drop={dropBefore ? "before" : undefined}
    >
      <div className="cb-script-lead">
        <button
          type="button"
          className="cb-script-handle"
          data-testid="script-handle"
          aria-label={t("Move {label}. Drag, or press the arrow keys.", { label: labelText })}
          title={t("Drag to reorder")}
          onPointerDown={(event) => handlers.dragStart(event, line.id)}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              event.stopPropagation();
              handlers.move(line.id, event.key === "ArrowUp" ? -1 : 1);
            }
          }}
        >
          <GripVertical aria-hidden />
        </button>
        <span className="cb-script-label" data-testid="script-label">{labelText}</span>
      </div>
      <div style={{ position: "relative" }}>
        <textarea
          ref={text}
          className="cb-script-text"
          data-testid="script-text"
          rows={1}
          value={draft}
          placeholder={line.role === "hook" ? t("The first thing you say") : line.role === "end" ? t("The last thing you say") : t("Type a line, or / for more")}
          aria-label={t("Line {label}", { label: labelText })}
          aria-describedby={warnings.length ? `warn-${line.id}` : undefined}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); setSlash(null); void flush(); }}
          onKeyDown={onKeyDown}
        />
        {warnings.length > 0 && (
          <p id={`warn-${line.id}`} className="cb-script-warn" data-testid="script-row-warning">
            <AlertTriangle aria-hidden />{warnings[0].message}
          </p>
        )}
        {slash !== null && (
          <div className="cb-script-slash" role="menu" aria-label={t("Line type")} data-testid="script-slash">
            {slashItems.map((item, index) => (
              <button key={item} type="button" role="menuitem" aria-selected={index === slash} onMouseDown={(event) => { event.preventDefault(); void chooseSlash(item); }}>
                {t(item)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="cb-script-shot">
        <label className="cb-script-layout">
          <LayoutIcon layout={line.layout} />
          <select
            data-testid="script-layout"
            aria-label={t("Shot for {label}", { label: labelText })}
            value={line.layout}
            onChange={(event) => handlers.layout(line.id, event.target.value as LayoutId)}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {LAYOUT_IDS.map((id) => <option key={id} value={id}>{t(LAYOUT_NAMES[id])}{id === line.layout && line.layoutSuggested ? ` (${t("suggested")})` : ""}</option>)}
          </select>
        </label>
        <input
          ref={note}
          className="cb-script-note"
          data-testid="script-note"
          aria-label={t("Shot note for {label}", { label: labelText })}
          placeholder={t("Shot note (optional)")}
          defaultValue={line.shotNote ?? ""}
          key={`${line.id}:${line.shotNote ?? ""}`}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }}
          onBlur={(event) => handlers.note(line.id, event.target.value)}
        />
      </div>
      {mine && (
        <div className="cb-script-suggest" data-testid="script-suggestion" role="note">
          <p>{mine.text}</p>
          {mine.reason && <p className="why">{mine.reason}</p>}
          <p className="keys">
            <span><kbd>{t("Tab")}</kbd> {t("to accept")}</span>
            <span><kbd>{t("Esc")}</kbd> {t("to skip")}</span>
            <button type="button" className="cb-script-btn" onClick={() => handlers.acceptSuggestion(line.id, mine.text)}>{t("Accept")}</button>
            <button type="button" className="cb-script-btn" onClick={() => handlers.skipSuggestion()}>{t("Skip")}</button>
          </p>
        </div>
      )}
    </li>
  );
}
