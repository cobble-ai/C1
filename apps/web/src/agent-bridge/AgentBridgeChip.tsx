import { useEffect, useState, useSyncExternalStore } from "react";
import { Bot, Check, Copy, PlugZap, RotateCcw } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { translateNow } from "@openreel/i18n/translate";
import { agentCommands, MANAGED, copyConnectCommand, getBridgeSnapshot, rotateBridgeToken, startAgentBridge, subscribeBridge } from "./client";

const STATUS: Record<ReturnType<typeof getBridgeSnapshot>["status"], string> = {
  offline: "No agent connected",
  connecting: "Connecting",
  paired: "Paired",
  refused: "Not connected. Restart the connection.",
  impostor: "Something else is using the connection port. Nothing was sent to it.",
};

function statusText(snapshot: ReturnType<typeof getBridgeSnapshot>): string {
  if (!snapshot.managed) return translateNow(STATUS[snapshot.status]);
  if (snapshot.status === "paired") return snapshot.agents.length ? translateNow("Connected: {agents}", { agents: snapshot.agents.join(", ") }) : translateNow("Paired, waiting for an agent");
  if (snapshot.status === "refused") return translateNow("Cobble is open in another tab");
  if (snapshot.status === "impostor") return translateNow(STATUS.impostor);
  return translateNow("Waiting for Cobble to start");
}

/**
 * One line: whether an agent is connected. The way to connect one is a copy button, not text on screen.
 * The token the companion must be started with is never shown; it is only in the command that is copied.
 */
export function AgentBridgeChip() {
  const t = useT();
  const snapshot = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const [copied, setCopied] = useState(false);

  useEffect(() => startAgentBridge(), []);
  useEffect(() => { if (MANAGED) void import("../services/auto-transcribe").then((module) => module.startAutoTranscribe()); }, []);

  const copy = async () => {
    const ok = MANAGED
      ? await navigator.clipboard?.writeText(agentCommands().claude).then(() => true, () => false)
      : await copyConnectCommand();
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };
  const connected = snapshot.status === "paired" && (!snapshot.managed || snapshot.agents.length > 0);

  return (
    <div data-testid="agent-bridge-chip" className="flex min-h-8 shrink-0 items-center gap-2 bg-bg-1 px-4 py-1 text-ui-xs text-fg-2">
      <Bot className="size-4 shrink-0" aria-hidden />
      <span className="font-semibold text-fg">{t("Agent")}</span>
      <span className="min-w-0 flex-1 truncate" role="status">{statusText(snapshot)}</span>
      <code className="sr-only" data-testid="agent-bridge-token">{snapshot.token}</code>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="cb-btn" data-quiet aria-label={connected ? t("Connection options") : t("Connect an agent")}>
            <PlugZap aria-hidden />{connected ? t("Connection") : t("Connect")}
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="flex w-[280px] flex-col gap-3 rounded-panel p-4">
          <h2 className="text-ui-sm font-semibold text-fg">{t("Connect an agent")}</h2>
          <p className="text-ui-xs text-fg-2">{t("Copy the command, then paste it into your agent’s terminal once. It connects to this project and nothing leaves your computer.")}</p>
          <button type="button" className="cb-btn" data-primary onClick={() => void copy()}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? t("Copied") : t("Copy connect command")}
          </button>
          {!snapshot.managed && (
            <button type="button" className="cb-btn" data-quiet onClick={rotateBridgeToken}>
              <RotateCcw aria-hidden />{t("Reset the connection")}
            </button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
