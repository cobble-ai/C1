/** Settings, What Cobble knows about you (prompt 26): every line with where it came from, Edit and Delete, and Forget everything. */
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useLanguage, useT } from "@openreel/i18n/react";
import { deleteKnown, editKnown, forgetEverything, readKnown, type KnownKind, type KnownLine } from "../../services/buddy/knows";
import { ideasByItself, setIdeasByItself } from "../../services/buddy/buddy-run";
import { subscribeMemory } from "../../services/buddy/memory";
import "../video-plan/script/script2.css";
import "./buddy.css";

const GROUPS: ReadonlyArray<[KnownKind, string]> = [["life", "What you said"], ["preference", "How you like things"], ["video", "Videos you made"], ["creator", "Creators you saved"]];

export function KnowsScreen({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { locale } = useLanguage();
  const [lines, setLines] = useState<KnownLine[] | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [auto, setAuto] = useState(ideasByItself);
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
      case "idea": return t("You tapped Not for me, {date}", { date });
      case "cuts": return t("From what you changed in your cuts, {date}", { date });
      case "project": return t("Finished {date}", { date });
      case "saved": return t("Saved {date}", { date });
      default: return date;
    }
  };
  const drop = async (id: string) => { await deleteKnown(id); read(); };
  return createPortal(
    <div className="cb-s2-pop-back" style={{ zIndex: 80 }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t("What Cobble knows about you")} className="cb-s2-pop cb-knows" data-wide data-testid="knows-screen">
        <div className="cb-s2-pop-head">
          <h2>{t("What Cobble knows about you")}</h2>
          <button type="button" className="cb-bd-x" aria-label={t("Close")} autoFocus onClick={onClose}><X aria-hidden /></button>
        </div>
        <p className="cb-knows-muted">{t("Only what you said or made. It stays on this computer, and only your own Claude reads it. A line you delete doesn't come back.")}</p>
        {lines && lines.length === 0 && <p className="cb-knows-muted" data-testid="knows-empty">{t("Nothing yet. What you tell Claude about yourself while planning a video shows here.")}</p>}
        {lines && GROUPS.map(([kind, title]) => {
          const mine = lines.filter((line) => line.kind === kind);
          if (!mine.length) return null;
          return (
            <section key={kind} aria-label={t(title)}>
              <h3>{t(title)}</h3>
              <ul>
                {mine.map((line) => (
                  <li key={line.id} data-testid="knows-line" data-kind={kind}>
                    {editing?.id === line.id ? (
                      <div>
                        <textarea aria-label={t("Edit this line")} data-testid="knows-edit-text" value={editing.text} autoFocus onChange={(event) => setEditing({ id: line.id, text: event.target.value })} onKeyDown={(event) => event.stopPropagation()} />
                        <div className="cb-idea-row">
                          <button type="button" className="cb-btn" data-testid="knows-edit-save" disabled={!editing.text.trim()} onClick={() => { editKnown(line.id, editing.text); setEditing(null); read(); }}>{t("Save")}</button>
                          <button type="button" className="cb-btn" data-quiet onClick={() => setEditing(null)}>{t("Cancel")}</button>
                        </div>
                      </div>
                    ) : <>
                      <div>{line.text}<small>{from(line)}</small></div>
                      {kind !== "creator" && <button type="button" className="cb-knows-act" data-testid="knows-edit" onClick={() => setEditing({ id: line.id, text: line.text })}>{t("Edit")}</button>}
                      <button type="button" className="cb-knows-act" data-testid="knows-delete" onClick={() => void drop(line.id)}>{t("Delete")}</button>
                    </>}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        <label className="cb-idea-row" style={{ minHeight: 44, fontSize: 13 }}>
          <input type="checkbox" checked={auto} data-testid="knows-auto" onChange={(event) => { setIdeasByItself(event.target.checked); setAuto(event.target.checked); }} />
          {t("Let Claude think of ideas by itself, at most twice a day")}
        </label>
        {asking ? (
          <div data-testid="knows-forget-ask">
            <p className="cb-knows-muted">{t("This deletes every line here, your saved creators and your ideas. Your videos and the reels you studied stay. It can't be undone.")}</p>
            <div className="cb-idea-row">
              <button type="button" className="cb-btn cb-home-danger" data-testid="knows-forget-confirm" onClick={() => { void forgetEverything().finally(() => { setAsking(false); read(); }); }}>{t("Forget everything")}</button>
              <button type="button" className="cb-btn" data-quiet onClick={() => setAsking(false)}>{t("Keep it")}</button>
            </div>
          </div>
        ) : <button type="button" className="cb-btn" style={{ alignSelf: "flex-start" }} data-testid="knows-forget" disabled={!lines?.length} onClick={() => setAsking(true)}>{t("Forget everything")}</button>}
      </div>
    </div>,
    document.body,
  );
}
