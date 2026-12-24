/** Under a reply: "Saved: you left your job in March" with Undo (prompt 26). One quiet line per thing saved. */
import { useT } from "@openreel/i18n/react";
import { useBuddyChat } from "../../services/buddy/chat-extras";
import { deleteKnown } from "../../services/buddy/knows";
import { memoryLine, useMemory } from "../../services/buddy/memory";
import "./buddy.css";

const lowerFirst = (text: string) => (/^(You|Your|Never|Always)\b/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

export function SavedLines({ runId }: { runId: string }) {
  const t = useT();
  const saved = useBuddyChat((state) => state.saved);
  useMemory();
  const mine = saved.filter((item) => item.runId === runId);
  if (!mine.length) return null;
  return (
    <>
      {mine.map((item) => {
        const line = memoryLine(item.lineId);
        return (
          <p key={item.lineId} className="cb-saved" role="status" data-testid="saved-line" data-undone={!line || undefined}>
            {line ? <>
              <span>{t("Saved: {line}", { line: lowerFirst(line.text) })}</span>
              <button type="button" data-testid="saved-undo" onClick={() => { void deleteKnown(item.lineId); useBuddyChat.getState().undo(item.lineId); }}>{t("Undo")}</button>
            </> : <span>{t("Not saved.")}</span>}
          </p>
        );
      })}
    </>
  );
}
