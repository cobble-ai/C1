/**
 * Home's one connection pill: a dot and "Claude" when connected, "Connecting…", or "Connect Claude". Its label says it in full. Every state the bridge and the agent check can be in maps to one of these (pillState).
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { AgentCliStatus } from "@openreel/agent-bridge/protocol";
import { useT } from "@openreel/i18n/react";
import { getBridgeSnapshot, startAgentBridge, subscribeBridge, type BridgeSnapshot } from "../../agent-bridge/client";
import { installAgentPanel, usePanel } from "../../agent-bridge/agent-panel";
import { SHOW_SETUP } from "../../services/first-run";
import { connectWords } from "../../services/plain-errors";

export type PillState = "connected" | "connecting" | "not-connected";

/** After pairing, how long the agent check gets before "Connecting…" becomes "not connected". */
export const AGENT_CHECK_GRACE_MS = 6_000;

/**
 * offline, refused (another tab), impostor (something else on the port) → not connected.
 * connecting → Connecting…, the first time; the quiet retries after the bridge was not found stay "not connected", so
 * the pill does not flicker every few seconds.
 * paired: an agent checked in, or Claude Code is ready → connected; Claude Code is being looked for (checking, or no
 * answer yet within the grace time) → Connecting…; missing, signed out, or no answer after the grace time → not connected.
 */
export function pillState(snapshot: Pick<BridgeSnapshot, "status" | "agents">, cli: AgentCliStatus | null, pairedForMs: number, retrying = false): PillState {
  if (snapshot.status === "connecting") return retrying ? "not-connected" : "connecting";
  if (snapshot.status !== "paired") return "not-connected";
  if (snapshot.agents.length > 0 || cli?.state === "ready") return "connected";
  if (cli?.state === "checking") return "connecting";
  if (!cli && pairedForMs < AGENT_CHECK_GRACE_MS) return "connecting";
  return "not-connected";
}

export function openSetup(): void {
  window.dispatchEvent(new Event(SHOW_SETUP));
}

export function ConnectionPill() {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);
  const [pairedAt, setPairedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => startAgentBridge(), []);
  // The panel's store hears which agent the bridge found; on Home the editor's panel is not there to listen yet.
  useEffect(() => installAgentPanel(), []);
  useEffect(() => {
    setPairedAt(bridge.status === "paired" ? Date.now() : null);
    if (bridge.status === "paired") setRetrying(false);
    else if (bridge.status !== "connecting") setRetrying(true);
  }, [bridge.status]);
  useEffect(() => {
    if (pairedAt === null) return;
    const timer = window.setTimeout(() => setNow(Date.now()), AGENT_CHECK_GRACE_MS + 50);
    return () => window.clearTimeout(timer);
  }, [pairedAt]);
  const state = pillState(bridge, cli, pairedAt === null ? 0 : Math.max(0, now - pairedAt), retrying);
  // An older bridge pairs, but refuses the newest tools: nothing works until it is started again.
  const behind = bridge.status === "paired" && bridge.outdated;
  const words = behind ? t("Your Cobble bridge is out of date. Restart it") : state === "connected" ? t("Claude Code connected") : state === "connecting" ? t("Connecting…") : t("Claude Code not connected");
  return (
    <div className="cb-pill" data-testid="home-agent" data-state={behind ? "not-connected" : state} data-bridge={bridge.status} data-connected={state === "connected" && !behind} role="status" aria-label={words} title={words}>
      <span className="cb-pill-dot" aria-hidden />
      {/* i18n-ignore: a name, the same in every language */}
      {state === "connected" && !behind && <span>Claude</span>}
      {state === "connecting" && !behind && <span>{t("Connecting…")}</span>}
      {(behind || state === "not-connected") && <button type="button" data-testid="home-connect" onClick={openSetup}>{behind ? t("Restart the bridge") : connectWords(cli, bridge.status === "paired")}</button>}
    </div>
  );
}
