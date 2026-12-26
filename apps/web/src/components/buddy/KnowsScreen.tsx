/**
 * What Cobble knows about you (prompt 26, redrawn in 28): Cobble telling you what it remembers. One kind at a time;
 * your own words are the big thing, the question they answered is small, and where a line came from is one tap away.
 * The creators you like, and what Cobble found from them, are here too.
 */
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil, Trash2, X } from "lucide-react";
import { useLanguage, useT } from "@openreel/i18n/react";
import { deleteKnown, editKnown, forgetEverything, readKnown, undoOf, type KnownKind, type KnownLine } from "../../services/buddy/knows";
import { ideasByItself, setIdeasByItself } from "../../services/buddy/buddy-run";
import { subscribeMemory } from "../../services/buddy/memory";
import { forgetTalk } from "../../services/buddy/talk";
import { Cobble } from "../brand/Cobble";
import { Creators } from "./Creators";
import "../video-plan/script/script2.css";
import "../home/home.css";
import "./buddy.css";

const GROUPS: ReadonlyArray<[KnownKind, string]> = [["life", "You said"], ["preference", "You like"], ["video", "You made"], ["creator", "Creators"]];

export function KnowsScreen({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { locale } = useLanguage();
  const [lines, setLines] = useState<KnownLine[] | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [auto, setAuto] = useState(ideasByItself);
  const [picked, setPicked] = useState<KnownKind | null>(null);
  const [open, setOpen] = useState("");
  const [undo, setUndo] = useState<{ back: () => void } | null>(null);
  const read = useCallback(() => { void readKnown().then(setLines, () => setLines([])); }, []);
  useEffect(() => { read(); return subscribeMemory(read); }, [read]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { if (editing) setEditing(null); else onClose(); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose, editing]);
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const from = (line: KnownLine): string => {
    const date = day.format(line.at);
    switch (line.where) {
      case "chat": return line.from ? t("You said it in “{chat}”, {date}", { chat: line.from, date }) : t("You said it in a chat, {date}", { date });
      case "answer": return t("You answered on Home, {date}", { date });
      case "idea": return t("You said “not that”, {date}", { date });
      case "cuts": return t("From what you changed in your cuts, {date}", { date });
      case "project": return t("Finished {date}", { date });
      case "saved": return t("Saved {date}", { date });
      default: return date;
    }
  };
  const drop = async (id: string) => { const back = undoOf(id); await deleteKnown(id); setUndo(back && { back }); read(); };
  const count = (kind: KnownKind) => lines?.filter((line) => line.kind === kind).length ?? 0;
  const tab = picked ?? GROUPS.find(([kind]) => count(kind))?.[0] ?? "life";
  const mine = lines?.filter((line) => line.kind === tab) ?? [];
  return createPortal(
    <div className="cb-s2-pop-back" style={{ zIndex: 80 }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t("What Cobble knows about you")} className="cb-s2-pop cb-knows" data-wide data-testid="knows-screen">
        <div className="cb-knows-head">
          <Cobble size={56} place="knows" />
          <h2>{lines?.length ? t("Here's what I remember") : t("I don't know you yet")}</h2>
          <button type="button" className="cb-round" aria-label={t("Close")} autoFocus onClick={onClose}><X aria-hidden /></button>
        </div>
        <div className="cb-knows-tabs" role="tablist" aria-label={t("What Cobble knows about you")}>
          {GROUPS.map(([kind, title]) => (
            <button key={kind} type="button" role="tab" className="cb-tap" aria-selected={tab === kind} data-quiet={tab !== kind || undefined} data-testid={`knows-tab-${kind}`} onClick={() => { setPicked(kind); setUndo(null); setEditing(null); setOpen(""); }}>{t(title)}{count(kind) > 0 && <small>{count(kind)}</small>}</button>
          ))}
        </div>
        <div className="cb-knows-body" role="tabpanel">
          {tab === "creator" ? <Creators /> : lines && !mine.length && <p className="cb-knows-muted" data-testid="knows-empty">{t("Nothing yet.")}</p>}
          {tab !== "creator" && (
            <ul>
              {mine.map((line) => (
                <li key={line.id} data-testid="knows-line" data-kind={line.kind}>
                  {editing?.id === line.id ? (
                    <div>
                      <textarea aria-label={t("Edit this line")} data-testid="knows-edit-text" value={editing.text} autoFocus onChange={(event) => setEditing({ id: line.id, text: event.target.value })} onKeyDown={(event) => event.stopPropagation()} />
                      <div className="cb-taps">
                        <button type="button" className="cb-tap" data-first data-testid="knows-edit-save" disabled={!editing.text.trim()} onClick={() => { editKnown(line.id, editing.text); setEditing(null); read(); }}>{t("Save")}</button>
                        <button type="button" className="cb-tap" data-quiet onClick={() => setEditing(null)}>{t("Cancel")}</button>
                      </div>
                    </div>
                  ) : <>
                    <button type="button" className="cb-knows-line" data-own title={from(line)} aria-expanded={open === line.id} onClick={() => setOpen(open === line.id ? "" : line.id)}>
                      {line.question && <small>{line.question}</small>}
                      <span>{line.question && line.said ? line.said : line.text}</span>
                      {open === line.id && <small data-testid="knows-from">{from(line)}</small>}
                    </button>
                    <button type="button" className="cb-round" data-testid="knows-edit" aria-label={t("Edit")} title={t("Edit")} onClick={() => setEditing({ id: line.id, text: line.question && line.said ? line.said : line.text })}><Pencil aria-hidden /></button>
                    <button type="button" className="cb-round" data-testid="knows-delete" aria-label={t("Delete")} title={t("Delete")} onClick={() => void drop(line.id)}><Trash2 aria-hidden /></button>
                  </>}
                </li>
              ))}
            </ul>
          )}
        </div>
        {undo && <p className="cb-knows-gone" role="status" data-testid="knows-gone">{t("Forgotten.")} <button type="button" className="cb-tap" data-quiet data-testid="knows-undo" onClick={() => { undo.back(); setUndo(null); read(); }}>{t("Undo")}</button></p>}
        {asking ? (
          <div className="cb-knows-foot" data-testid="knows-forget-ask">
            <p>{t("Forget all of it, your creators and ideas too? Your videos stay.")}</p>
            <button type="button" className="cb-tap cb-home-danger" data-testid="knows-forget-confirm" onClick={() => { forgetTalk(); void forgetEverything().finally(() => { setAsking(false); read(); }); }}>{t("Forget everything")}</button>
            <button type="button" className="cb-tap" data-quiet onClick={() => setAsking(false)}>{t("Keep it")}</button>
          </div>
        ) : (
          <div className="cb-knows-foot">
            <label title={t("At most twice a day.")}>
              <input type="checkbox" checked={auto} data-testid="knows-auto" onChange={(event) => { setIdeasByItself(event.target.checked); setAuto(event.target.checked); }} />
              {t("Let Cobble think of ideas by itself")}
            </label>
            <button type="button" className="cb-tap" data-quiet data-testid="knows-forget" disabled={!lines?.length} onClick={() => setAsking(true)}>{t("Forget everything")}</button>
          </div>
        )}
        <p className="cb-knows-muted">{t("It stays on this computer. Only your own Claude reads it.")}</p>
      </div>
    </div>,
    document.body,
  );
}
