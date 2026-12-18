import { useMemo, useState, useSyncExternalStore } from "react";
import { describePlanCounts, lineLabels, parsePlanText, PLAN_ASSISTANT_INSTRUCTION, type ProjectVideoPlan, type VideoPlan } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";

export type PlanTab = "paste" | "script" | "none";

/** The parsed paste. Empty text parses to no lines and is not an error: it means no plan. */
export function usePastedPlan(text: string) {
  return useMemo(() => (text.trim() ? parsePlanText(text) : null), [text]);
}

export interface PlanPanelProps {
  tab: PlanTab;
  onTab: (tab: PlanTab) => void;
  text: string;
  onText: (text: string) => void;
  parsed: ReturnType<typeof usePastedPlan>;
  /** The project's plan, when it has lines. */
  existing: ProjectVideoPlan | undefined;
  projectId: string | undefined;
  /** "Tidy with my agent": true when the request was sent. */
  onTidy: (text: string) => Promise<boolean>;
  tidied: boolean;
}

function useAgentReady(): boolean {
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((s) => s.cli?.state);
  const running = usePanel((s) => Boolean(s.running()));
  return bridge.status === "paired" && cli === "ready" && !running;
}

export function PlanPanel({ tab, onTab, text, onText, parsed, existing, projectId, onTidy, tidied }: PlanPanelProps) {
  const t = useT();
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const agent = useAgentReady();
  const lines = existing?.plan.lines ?? [];
  const hasScript = lines.length > 0;
  const tabs: Array<{ id: PlanTab; label: string }> = [
    { id: "paste", label: t("Paste it") },
    ...(hasScript ? [{ id: "script" as const, label: t("My script") }] : []),
    { id: "none", label: t("No plan") },
  ];
  const labels = lineLabels(lines);

  const copyInstruction = async () => {
    try {
      await navigator.clipboard.writeText(PLAN_ASSISTANT_INSTRUCTION);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };

  return (
    <section className="cb-nv-card" aria-labelledby="nv-plan-heading" data-testid="nv-plan">
      <h2 id="nv-plan-heading">{t("Your plan")} <small>{t("Optional")}</small></h2>
      <div className="cb-nv-tabs" role="tablist" aria-label={t("Where your plan comes from")}>
        {tabs.map((entry) => (
          <button key={entry.id} type="button" role="tab" id={`nv-tab-${entry.id}`} aria-selected={tab === entry.id} aria-controls="nv-tab-panel" data-testid={`nv-tab-${entry.id}`} className="cb-nv-tab" onClick={() => onTab(entry.id)}>
            {entry.label}
          </button>
        ))}
      </div>
      <div id="nv-tab-panel" role="tabpanel" aria-labelledby={`nv-tab-${tab}`} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {tab === "paste" && (
          <>
            <textarea
              className="cb-nv-paste"
              data-testid="nv-paste"
              aria-label={t("Paste your script or plan")}
              placeholder={t("Paste your script or plan here. A chat answer, a Google Doc or a note all work.")}
              value={text}
              onChange={(event) => onText(event.target.value)}
            />
            {parsed && (
              <div data-testid="nv-parse" data-lines={parsed.counts.lines}>
                <p className="cb-nv-result" role="status">{describePlanCounts(parsed.counts)}</p>
                {parsed.unsure.length > 0 && (
                  <ul className="cb-nv-unsure" data-testid="nv-unsure">
                    {parsed.unsure.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                )}
              </div>
            )}
            {hasScript && parsed && parsed.counts.lines > 0 && <p className="cb-nv-note" data-testid="nv-replaces">{t("This replaces your script. Undo in the editor brings it back.")}</p>}
            <div className="cb-nv-actions">
              <button type="button" className="cb-nv-btn" data-testid="nv-use-with" onClick={() => void copyInstruction()}>{t("Use with Claude or ChatGPT")}</button>
              {agent && (
                <button type="button" className="cb-nv-btn" data-testid="nv-tidy" disabled={!text.trim()} onClick={() => void onTidy(text)}>{t("Tidy with my agent")}</button>
              )}
            </div>
            {copied === "yes" && <p className="cb-nv-note" role="status" data-testid="nv-copied">{t("Copied. Paste it into Claude or ChatGPT with your idea, then paste the answer here.")}</p>}
            {copied === "no" && <p className="cb-nv-error" role="alert">{t("Cobble could not copy it. Select the text in your browser and try again.")}</p>}
            {tidied && <p className="cb-nv-note" role="status" data-testid="nv-tidied">{t("Sent to your agent. Its plan appears under My script.")}</p>}
          </>
        )}
        {tab === "script" && hasScript && (
          <>
            <p className="cb-nv-note" data-testid="nv-script-count">{t("Lines in your script: {count}", { count: lines.length })}</p>
            <ol className="cb-nv-script" data-testid="nv-script">
              {lines.map((line, index) => (
                <li key={line.id}><span>{labels[index]}</span><span>{line.text || "…"}</span></li>
              ))}
            </ol>
            {projectId && <a className="cb-nv-btn" style={{ alignSelf: "flex-start" }} href={`#/project/${encodeURIComponent(projectId)}/script`}>{t("Edit in Script")}</a>}
          </>
        )}
        {tab === "none" && (
          <p className="cb-nv-note" data-testid="nv-none">
            {hasScript ? t("You have a script, so it stays. Cobble drafts a plan only when there is none.") : t("Cobble will draft a plan from your clips on the next screen.")}
          </p>
        )}
      </div>
    </section>
  );
}

export type { VideoPlan };
