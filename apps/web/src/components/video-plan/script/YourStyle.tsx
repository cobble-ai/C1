/**
 * Your style, from the sidebar's profile menu (prompt 17): the script rules moved here from the Script screen, with
 * where they are kept, and the speaking rate. The full style sheet is one link away.
 */
import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { SCRIPT_RULE_IDS, rateSource, type ScriptRuleId } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { saveScriptRules, useScriptRules } from "../../../video-plan/script-rules-store";
import { useSpeakingRate } from "../../../video-plan/speaking-rate-store";
import { YourInstagram } from "./YourInstagram";
import { deleteStyleNote, styleNotes, subscribeStyleNotes, type StyleNote } from "../../../services/style-notes";

/** What Cobble learned from the person's last cuts (prompt 21): at most 5 plain lines, each deletable. */
function StyleNotes() {
  const t = useT();
  const key = useSyncExternalStore(subscribeStyleNotes, () => JSON.stringify(styleNotes().map((note) => note.id)));
  const notes: StyleNote[] = key ? styleNotes() : [];
  return (
    <section data-testid="style-notes" aria-label={t("What you change")}>
      <h3>{t("What you change")}</h3>
      {notes.length === 0 ? (
        <p className="cb-s2-muted">{t("Nothing yet. I learn from what you change.")}</p>
      ) : (
        <ul className="cb-style-notes">
          {notes.map((note) => (
            <li key={note.id} data-testid="style-note">
              <span>{noteText(t, note)}</span>
              <button type="button" className="cb-s2-icon" aria-label={t("Delete this note")} title={t("Delete this note")} data-testid="style-note-delete" onClick={() => deleteStyleNote(note.id)}><X aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A note in the person's language; what they said stays in their words. */
function noteText(t: ReturnType<typeof useT>, note: StyleNote): string {
  switch (note.kind) {
    case "trim-start": return t("You trim the start of lines short.");
    case "trim-end": return t("You end lines a little early.");
    case "keep-pauses": return t("You keep your pauses in.");
    case "broll-part": return note.value === "middle" ? t("You use the middle of a B-roll clip.") : t("You use the end of a B-roll clip.");
    case "caption-words": return note.value === 1 ? t("You like one word per caption.") : t("You like {count} words per caption.", { count: String(note.value) });
    default: return note.text;
  }
}

export const RULE_TEXT: Record<ScriptRuleId, string> = {
  connector: "No line starts with “and then”",
  hookWords: "Words in the hook",
  numbers: "Numbers in the script",
  length: "Seconds long, at most",
  lineWords: "Words in a line",
};

export function YourStyle({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { rules, keptWith, styleName } = useScriptRules();
  const rate = useSpeakingRate();
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const set = (id: ScriptRuleId, patch: Partial<{ on: boolean; limit: number }>) => saveScriptRules({ ...rules, [id]: { ...rules[id], ...patch } });
  return createPortal(
    <div className="cb-s2-pop-back" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={t("Your style")} className="cb-s2-pop" data-testid="your-style">
        <div className="cb-s2-pop-head">
          <h2>{t("Your style")}</h2>
          <button type="button" className="cb-s2-icon" aria-label={t("Close")} onClick={onClose}><X aria-hidden /></button>
        </div>
        <p className="cb-s2-muted" data-testid="your-style-rate">{rate.source === "measured" ? t("You speak {rate} words a second.", { rate: String(rate.wordsPerSecond), count: String(rate.clips) }) : t("{rate} words a second, until I've heard you more.", { rate: String(rate.wordsPerSecond) })}</p>
        <h3>{t("Script rules")}</h3>
        {SCRIPT_RULE_IDS.map((id) => (
          <div key={id} className="cb-script-rule">
            <label>
              <input type="checkbox" checked={rules[id].on} onChange={(event) => set(id, { on: event.target.checked })} aria-label={t(RULE_TEXT[id])} data-testid={`rule-${id}`} />
              <span>{t(RULE_TEXT[id])}</span>
            </label>
            {id !== "connector" && (
              <input type="number" min={1} value={rules[id].limit} aria-label={t("Limit")} data-testid={`rule-${id}-limit`}
                onChange={(event) => { const n = Number(event.target.value); if (Number.isFinite(n) && n >= 1) set(id, { limit: Math.round(n) }); }}
                onKeyDown={(event) => event.stopPropagation()} />
            )}
          </div>
        ))}
        <StyleNotes />
        <YourInstagram />
        <p className="sr-only" data-testid="your-style-kept">{keptWith === "style" ? t("Kept with your style “{name}”.", { name: styleName ?? "" }) : t("Kept on this device.")}</p>
        <p className="cb-s2-muted" title={rateSource(rate)}>
          <button type="button" className="cb-link" onClick={() => { onClose(); window.dispatchEvent(new Event("cobble:style")); }}>{t("How you cut")}</button>
        </p>
      </div>
    </div>,
    document.body,
  );
}
