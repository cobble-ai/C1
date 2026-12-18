import { AlertTriangle, Check } from "lucide-react";
import { SCRIPT_RULE_IDS, type PlanLine, type ScriptRuleId, type ScriptRules, type ScriptWarning } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { saveScriptRules } from "../../../video-plan/script-rules-store";

interface Props {
  lines: readonly PlanLine[];
  warnings: readonly ScriptWarning[];
  rules: ScriptRules;
  keptWith: "style" | "device";
  styleName?: string;
  /** The agent can be asked for a rewrite of one line. */
  canFix: boolean;
  onGo: (lineId: string) => void;
  onFix: (line: PlanLine, warning: ScriptWarning) => void;
}

const RULE_TEXT: Record<ScriptRuleId, string> = {
  connector: "A line does not start with “and then”, “and”, “also” or “plus”",
  hookWords: "The hook has at most this many words",
  numbers: "The whole script has at most this many spoken numbers",
  length: "The script runs at most this many seconds",
  lineWords: "No line has more than this many words",
};

export function ScriptCheckPanel({ lines, warnings, rules, keptWith, styleName, canFix, onGo, onFix }: Props) {
  const t = useT();
  const set = (id: ScriptRuleId, patch: Partial<{ on: boolean; limit: number }>) => saveScriptRules({ ...rules, [id]: { ...rules[id], ...patch } });
  return (
    <section className="cb-script-card" aria-label={t("Script check")} data-testid="script-check">
      <h2>{t("Script check")}</h2>
      <div className="cb-script-scroll">
        {warnings.length === 0 ? (
          <p className="cb-script-ok" data-testid="script-check-ok"><Check size={14} aria-hidden style={{ verticalAlign: "-2px" }} /> {lines.length ? t("No warnings.") : t("Nothing to check yet.")}</p>
        ) : (
          <ul className="cb-script-warnings">
            {warnings.map((warning, index) => {
              const line = lines.find((l) => l.id === warning.lineId);
              return (
                <li key={`${warning.rule}-${warning.lineId ?? "all"}-${index}`} className="cb-script-warning" data-testid="script-warning" data-rule={warning.rule}>
                  <button type="button" className="go" disabled={!line} onClick={() => line && onGo(line.id)}>
                    <AlertTriangle size={13} aria-hidden style={{ verticalAlign: "-2px", marginRight: 4 }} />
                    {warning.message}
                    {warning.label && <span className="where"> · {warning.label === "Hook" || warning.label === "End" ? t(warning.label) : t("Line {label}", { label: warning.label })}</span>}
                  </button>
                  {warning.fixable && line && canFix && (
                    <button type="button" className="cb-script-btn" data-testid="script-fix" onClick={() => onFix(line, warning)}>{t("Fix")}</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <details className="cb-script-rules">
          <summary>{t("Rules")}</summary>
          {SCRIPT_RULE_IDS.map((id) => (
            <div key={id} className="cb-script-rule">
              <label>
                <input type="checkbox" checked={rules[id].on} onChange={(event) => set(id, { on: event.target.checked })} aria-label={t(RULE_TEXT[id])} />
                <span>{t(RULE_TEXT[id])}</span>
              </label>
              {id !== "connector" && (
                <input
                  type="number"
                  min={1}
                  value={rules[id].limit}
                  aria-label={t("Limit")}
                  onChange={(event) => { const n = Number(event.target.value); if (Number.isFinite(n) && n >= 1) set(id, { limit: Math.round(n) }); }}
                  onKeyDown={(event) => event.stopPropagation()}
                />
              )}
            </div>
          ))}
          <p className="cb-script-kept">{keptWith === "style" ? t("Kept with your style “{name}”.", { name: styleName ?? "" }) : t("Kept on this device.")}</p>
        </details>
      </div>
    </section>
  );
}
