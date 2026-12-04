import { useEffect, useState, useSyncExternalStore } from "react";
import { copyConnectCommand, getBridgeSnapshot, rotateBridgeToken, startAgentBridge, subscribeBridge } from "./client";

const STATUS: Record<ReturnType<typeof getBridgeSnapshot>["status"], string> = {
  offline: "Companion not running",
  connecting: "Connecting",
  paired: "Paired",
  refused: "Token refused — restart the companion with this token",
  impostor: "Something else is on the bridge port and could not prove it has this token. Nothing was sent to it.",
};

/** Shows the one-time token the companion must be started with. The token is not saved. */
export function AgentBridgeChip() {
  const snapshot = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => startAgentBridge(), []);

  return (
    <div
      data-testid="agent-bridge-chip"
      className="flex min-h-7 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 bg-bg-1 px-2 py-1 text-[11px] text-fg-2"
    >
      <span className="font-medium text-fg">Agent</span>
      <span>{STATUS[snapshot.status]}</span>
      <code className="sr-only" data-testid="agent-bridge-token">{snapshot.token}</code>
      {revealed && <code className="min-w-0 flex-1 truncate font-mono text-[10px] text-fg">{snapshot.token}</code>}
      <button type="button" className="text-fg-2 hover:text-fg" onClick={() => setRevealed((value) => !value)}>
        {revealed ? "Hide token" : "Show token"}
      </button>
      <button
        type="button"
        className="text-fg-2 hover:text-fg"
        onClick={() => {
          void copyConnectCommand().then((ok) => {
            if (!ok) return;
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? "Copied" : "Copy connect command"}
      </button>
      <button type="button" className="text-fg-2 hover:text-fg" onClick={rotateBridgeToken}>
        New token
      </button>
    </div>
  );
}
