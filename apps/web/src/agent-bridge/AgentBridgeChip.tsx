import { useEffect, useState, useSyncExternalStore } from "react";
import { copyBridgeToken, getBridgeSnapshot, rotateBridgeToken, startAgentBridge, subscribeBridge } from "./client";

const STATUS: Record<ReturnType<typeof getBridgeSnapshot>["status"], string> = {
  offline: "Companion not running",
  connecting: "Connecting",
  paired: "Paired",
  refused: "Token refused — restart the companion with this token",
};

/** Shows the one-time token the companion must be started with. The token is not saved. */
export function AgentBridgeChip() {
  const snapshot = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const [copied, setCopied] = useState(false);

  useEffect(() => startAgentBridge(), []);

  return (
    <div
      data-testid="agent-bridge-chip"
      className="flex h-7 shrink-0 items-center gap-2 border-t border-border bg-bg-1 px-2 text-[11px] text-fg-2"
    >
      <span className="font-medium text-fg">Agent bridge</span>
      <span>{STATUS[snapshot.status]}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-[10px] text-fg" title={snapshot.token}>
        {snapshot.token}
      </code>
      <button
        type="button"
        className="text-fg-2 hover:text-fg"
        onClick={() => {
          void copyBridgeToken().then((ok) => {
            if (!ok) return;
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? "Copied" : "Copy token"}
      </button>
      <button type="button" className="text-fg-2 hover:text-fg" onClick={rotateBridgeToken}>
        New token
      </button>
    </div>
  );
}
