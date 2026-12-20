/** "Paste a script I wrote": the plan parser New video's paste box uses, then the script is in the doc. */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { parsePlanText } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { setPastedPlan } from "../../../video-plan/script-actions";
import { agentReady, askAgentToTidy } from "../../../video-plan/script-context";

export function PasteScript({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const parsed = useMemo(() => (text.trim() ? parsePlanText(text) : null), [text]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const use = async () => {
    if (!parsed?.plan.lines.length) return;
    await setPastedPlan(parsed.plan);
    onClose();
  };
  return createPortal(
    <div className="cb-s2-pop-back" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={t("Paste a script I wrote")} className="cb-s2-pop" data-wide data-testid="script-paste">
        <div className="cb-s2-pop-head">
          <h2>{t("Paste a script I wrote")}</h2>
          <button type="button" className="cb-s2-icon" aria-label={t("Close")} onClick={onClose}><X aria-hidden /></button>
        </div>
        <textarea data-testid="script-paste-text" rows={10} value={text} autoFocus placeholder={t("Paste your script: one line per spoken line. Shot notes in brackets are fine.")}
          onChange={(event) => setText(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
        {parsed && <p className="cb-s2-muted" data-testid="script-paste-found">{t("Found {lines} lines, {shots} shots.", { lines: String(parsed.counts.lines), shots: String(parsed.counts.shots) })}</p>}
        <div className="cb-s2-pop-actions">
          {agentReady() && <button type="button" className="cb-script-btn" disabled={!text.trim()} onClick={() => { if (askAgentToTidy(text)) onClose(); }}>{t("Tidy it with Claude")}</button>}
          <button type="button" className="cb-script-btn" data-solid data-testid="script-paste-use" disabled={!parsed?.plan.lines.length} onClick={() => void use()}>{t("Use this script")}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
