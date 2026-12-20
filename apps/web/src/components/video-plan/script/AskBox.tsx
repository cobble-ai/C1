/**
 * ⌘K / Ctrl+K on the Script screen (prompt 17). With words selected in a line, a small box opens next to them:
 * "Ask about this…" and three chips. With nothing selected it opens centred: "Ask Cobble anything about this script".
 * Sending puts the selected words and their line into the chat as context (for the agent; the chat shows what was
 * typed). A change comes back as a suggested edit on the line (script_suggest_line), never applied by itself.
 * Escape closes it; ⌘K again sends what is typed.
 */
import { useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { createPortal } from "react-dom";
import { lineLabels } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { planState } from "../../../video-plan/plan-commands";
import { agentReady } from "../../../video-plan/script-context";
import { isAskKey } from "../../../video-plan/script-view-store";

export interface AskSelection { text: string; lineId?: string; rect?: { left: number; top: number; bottom: number } }

/** What is selected now: words in a line's text box, or text selected anywhere else on the screen. */
export function currentSelection(): AskSelection | null {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) {
    const { selectionStart: a, selectionEnd: b } = active;
    if (a !== null && b !== null && b > a) {
      const row = active.closest<HTMLElement>("[data-line-id]");
      const box = active.getBoundingClientRect();
      return { text: active.value.slice(a, b), lineId: row?.dataset.lineId, rect: { left: box.left, top: box.top, bottom: box.bottom } };
    }
    return null;
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const range = selection.getRangeAt(0);
  const box = range.getBoundingClientRect();
  const node = range.commonAncestorContainer;
  const row = (node instanceof HTMLElement ? node : node.parentElement)?.closest<HTMLElement>("[data-line-id]");
  return { text, lineId: row?.dataset.lineId, rect: { left: box.left, top: box.top, bottom: box.bottom } };
}

/** The agent-only context for a question about the selection. */
export function askContext(selection: AskSelection | null): string {
  const lines = planState()?.plan.lines ?? [];
  if (!selection) return "The person asked about the whole script from the Script screen's ⌘K box. Read it with plan_read first. If they ask for a change to a line, offer it with script_suggest_line rather than editing the line.";
  const index = selection.lineId ? lines.findIndex((l) => l.id === selection.lineId) : -1;
  const line = index >= 0 ? lines[index] : undefined;
  const label = line ? lineLabels(lines)[index] : "";
  return [
    `The person selected these words${line ? ` in ${label === "Hook" || label === "End" ? `the ${label.toLowerCase()}` : `line ${label}`} (lineId ${line.id})` : ""}: "${selection.text.slice(0, 600)}"`,
    line ? `The whole line: "${line.text}"` : "",
    line ? `Answer about these words. If the answer is a change, offer the whole new line with script_suggest_line (lineId ${line.id}) and say in one short sentence why; never edit the line directly. Keep their words where you can and never invent facts.` : "If the answer is a change to a line, offer it with script_suggest_line.",
  ].filter(Boolean).join("\n");
}

const CHIPS = ["Shorter", "Punchier", "Say it like me"] as const;
const CHIP_ASK: Record<(typeof CHIPS)[number], string> = {
  Shorter: "Make this shorter.",
  Punchier: "Make this punchier.",
  "Say it like me": "Say this the way I talk (look at my past videos and style).",
};

export function AskBox({ selection, onClose }: { selection: AskSelection | null; onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ready = agentReady();
  const send = (words: string) => {
    const said = words.trim();
    if (!said) return;
    if (usePanel.getState().send(said, { context: askContext(selection) })) onClose();
  };
  const latest = useRef({ text, send });
  latest.current = { text, send };
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      else if (isAskKey(event)) { event.preventDefault(); event.stopPropagation(); latest.current.send(latest.current.text); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const near = selection?.rect;
  const style: React.CSSProperties = near
    ? { position: "fixed", left: Math.max(12, Math.min(near.left, window.innerWidth - 420)), top: near.bottom + 8 > window.innerHeight - 160 ? Math.max(12, near.top - 150) : near.bottom + 8 }
    : {};
  return createPortal(
    <div className="cb-s2-askbg" data-near={near ? "true" : undefined} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="cb-s2-askbox" role="dialog" aria-label={selection ? t("Ask about this…") : t("Ask Cobble anything about this script")} data-testid="ask-box" data-selection={selection ? "true" : undefined} style={style}>
        {selection && <p className="cb-s2-askquote" data-testid="ask-quote">“{selection.text.length > 120 ? `${selection.text.slice(0, 120)}…` : selection.text}”</p>}
        <form onSubmit={(event) => { event.preventDefault(); send(text); }}>
          <input ref={input} data-testid="ask-input" value={text} disabled={!ready} onChange={(event) => setText(event.target.value)}
            placeholder={selection ? t("Ask about this…") : t("Ask Cobble anything about this script")} aria-label={selection ? t("Ask about this…") : t("Ask Cobble anything about this script")} />
          <button type="submit" className="cb-send" data-testid="ask-send" aria-label={t("Send")} disabled={!ready || !text.trim()}><ArrowUp aria-hidden /></button>
        </form>
        {selection && ready && (
          <div className="cb-s2-askchips">
            {CHIPS.map((chip) => <button key={chip} type="button" className="cb-chip-s2" data-testid="ask-chip" onClick={() => send(t(CHIP_ASK[chip]))}>{t(chip)}</button>)}
          </div>
        )}
        {!ready && <p className="cb-s2-muted">{t("Connect Claude Code to get help writing")}</p>}
      </div>
    </div>,
    document.body,
  );
}
