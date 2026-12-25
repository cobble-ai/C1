import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { LAYOUT_IDS, LAYOUT_NAMES, openGaps, type LayoutId, type PlanLine, type PlanRole, type ScriptWarning } from "@openreel/core";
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
  /** A gap chip was clicked: open its tiny question. */
  gap: (lineId: string, gapId: string) => void;
  /** The fix link under a check note, when an agent can make it. */
  fix?: (line: PlanLine, warning: ScriptWarning) => void;
}

/** The check note under a line: "About 6 s: long for a first line · Shorten it". */
export function checkNote(warning: ScriptWarning, seconds: number | undefined, t: (s: string, v?: Record<string, string>) => string): { text: string; fix: string } {
  const about = seconds !== undefined && (warning.rule === "hookWords" || warning.rule === "lineWords") ? `${t("About {s} s", { s: seconds < 10 ? seconds.toFixed(1) : String(Math.round(seconds)) })}: ` : "";
  const text = warning.rule === "hookWords" ? t("long for a first line") : warning.rule === "lineWords" ? t("long for one line") : t(warning.message);
  const fix = warning.rule === "connector" ? t("Fix the start") : warning.rule === "numbers" ? t("Fewer numbers") : t("Shorten it");
  return { text: `${about}${text}`, fix };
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
  /** Seconds the line takes to say, for the check note. */
  seconds?: number;
  /** Doc view: check notes go in the margin, not under the line. */
  notesInMargin?: boolean;
}

const SLASH_ITEMS = ["Hook", "Line", "End", "B-roll note", "Screen note"] as const;
type SlashItem = (typeof SLASH_ITEMS)[number];

const COMMIT_AFTER_MS = 600;

export function ScriptRow({ line, label, warnings, suggestion, focus, dragging, dropBefore, handlers, rowRef, seconds, notesInMargin }: Props) {
  const t = useT();
  const text = useRef<HTMLTextAreaElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);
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
  const gaps = openGaps({ ...line, text: draft });
  const showGaps = gaps.length > 0 && !focused;
  const check = warnings.length ? checkNote(warnings[0], seconds, t) : null;

  return (
    <li
      ref={rowRef}
      className="cb-script-row"
      data-testid="script-row"
      data-line-id={line.id}
      data-role={line.role}
      data-warn={warnings.length ? "true" : undefined}
      data-gaps={gaps.length || undefined}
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
          data-covered={showGaps || undefined}
        />
        {showGaps && (
          // The line with its gaps as chips. Clicking the words puts the cursor in the line; clicking a gap asks.
          <div className="cb-script-gaptext" data-testid="script-gaptext" onMouseDown={(event) => { if ((event.target as HTMLElement).closest("button")) return; event.preventDefault(); text.current?.focus(); }}>
            {(() => {
              const parts: React.ReactNode[] = [];
              let at = 0;
              gaps.forEach((gap) => {
                if (gap.start > at) parts.push(<span key={`t${at}`}>{draft.slice(at, gap.start)}</span>);
                parts.push(<button key={gap.id} type="button" className="cb-gap" data-testid="script-gap" data-gap-id={gap.id} title={gap.question} onClick={() => handlers.gap(line.id, gap.id)}>{gap.label}</button>);
                at = gap.end;
              });
              if (at < draft.length) parts.push(<span key={`t${at}`}>{draft.slice(at)}</span>);
              return parts;
            })()}
          </div>
        )}
        {check && !notesInMargin && (
          <p id={`warn-${line.id}`} className="cb-script-warn" data-testid="script-row-warning" data-rule={warnings[0].rule}>
            <span>{check.text}</span>
            {warnings[0].fixable && handlers.fix && <> · <button type="button" className="cb-link" data-testid="script-fix" onClick={() => handlers.fix?.(line, warnings[0])}>{check.fix}</button></>}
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
        <label className="cb-script-layout" title={t(LAYOUT_NAMES[line.layout])}>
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
        <textarea
          rows={1}
          ref={note}
          className="cb-script-note"
          data-testid="script-note"
          aria-label={t("Shot note for {label}", { label: labelText })}
          placeholder={t(LAYOUT_NAMES[line.layout])}
          defaultValue={line.shotNote ?? ""}
          key={`${line.id}:${line.shotNote ?? ""}`}
          onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Enter") { event.preventDefault(); (event.target as HTMLTextAreaElement).blur(); } }}
          onBlur={(event) => handlers.note(line.id, event.target.value)}
        />
      </div>
      {mine && (
        // A suggested edit, never applied by itself: the old words struck through, the new ones beside them.
        <div className="cb-script-suggest" data-testid="script-suggestion" role="note">
          <p><del data-testid="script-suggestion-old">{line.text}</del> <ins data-testid="script-suggestion-new">{mine.text}</ins></p>
          {mine.reason && <p className="why">{mine.reason}</p>}
          <p className="keys">
            <button type="button" className="cb-script-btn" data-solid data-testid="script-suggestion-accept" onClick={() => handlers.acceptSuggestion(line.id, mine.text)}>{t("Accept")}</button>
            <button type="button" className="cb-script-btn" data-testid="script-suggestion-undo" onClick={() => handlers.skipSuggestion()}>{t("Undo")}</button>
            <span><kbd>{t("Tab")}</kbd> {t("to accept")} · <kbd>{t("Esc")}</kbd> {t("to undo")}</span>
          </p>
        </div>
      )}
    </li>
  );
}
