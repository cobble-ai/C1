/**
 * The connection on Home: a button only when something needs doing ("Connect Claude", "Restart the bridge"). While it is
 * fine or being looked for it says so to a screen reader and in the account menu. Every state the bridge and the agent
 * check can be in maps to one of three (pillState).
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

/** The state now, and in words. Home starts the bridge; the account menu only reads it. */
export function useConnection(): { state: PillState; behind: boolean; words: string } {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);
  const [pairedAt, setPairedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const [retrying, setRetrying] = useState(false);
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
  // An older bridge pairs, but refuses the newest tools: nothing works until it is started again.
  const behind = bridge.status === "paired" && bridge.outdated;
  const found = pillState(bridge, cli, pairedAt === null ? 0 : Math.max(0, now - pairedAt), retrying);
  const state = behind ? "not-connected" : found;
  return { state, behind, words: behind ? t("Your Cobble bridge is out of date. Restart it") : state === "connected" ? t("Claude connected") : state === "connecting" ? t("Connecting…") : t("Claude not connected") };
}

export function ConnectionPill() {
  const t = useT();
  const { state, behind, words } = useConnection();
  const status = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot).status;
  const cli = usePanel((panel) => panel.cli);
  useEffect(() => startAgentBridge(), []);
  // The panel's store hears which agent the bridge found; on Home the editor's panel is not there to listen yet.
  useEffect(() => installAgentPanel(), []);
  return (
    <div className="cb-connect" data-testid="home-agent" data-state={state} data-bridge={status} data-connected={state === "connected"}>
      <span role="status" className="sr-only">{words}</span>
      {state === "not-connected" && <button type="button" className="cb-tap" data-testid="home-connect" title={words} onClick={openSetup}>{behind ? t("Restart the bridge") : connectWords(cli, status === "paired")}</button>}
    </div>
  );
}
