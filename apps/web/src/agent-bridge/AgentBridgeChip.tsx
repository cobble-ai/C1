import { useEffect, useState, useSyncExternalStore } from "react";
import { Check, Copy, RotateCcw } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@openreel/ui";
import type { AgentCliStatus } from "@openreel/agent-bridge/protocol";
import { useT } from "@openreel/i18n/react";
import { translateNow } from "@openreel/i18n/translate";
import { agentCommands, MANAGED, copyConnectCommand, getBridgeSnapshot, rotateBridgeToken, startAgentBridge, subscribeBridge } from "./client";
import { usePanel } from "./agent-panel";

const STATUS: Record<ReturnType<typeof getBridgeSnapshot>["status"], string> = {
  offline: "No agent connected",
  connecting: "Connecting",
  paired: "Paired",
  refused: "Not connected. Restart the connection.",
  impostor: "Something else is using the connection port. Nothing was sent to it.",
};

function bridgeText(snapshot: ReturnType<typeof getBridgeSnapshot>): string {
  if (!snapshot.managed) return translateNow(STATUS[snapshot.status]);
  if (snapshot.status === "paired") return snapshot.agents.length ? translateNow("Connected: {agents}", { agents: snapshot.agents.join(", ") }) : translateNow("Paired, waiting for an agent");
  if (snapshot.status === "refused") return translateNow("Cobble is open in another tab");
  if (snapshot.status === "impostor") return translateNow(STATUS.impostor);
  return translateNow("Waiting for Cobble to start");
}

function cliText(cli: AgentCliStatus | null): string {
  if (!cli) return translateNow("no agent found yet");
  if (cli.state === "checking") return translateNow("looking for Claude Code or Codex");
  if (cli.state === "missing") return translateNow("Claude Code is not installed");
  return cli.name ? translateNow("{name} is not signed in", { name: cli.name }) : translateNow("your agent is not signed in");
}

/**
 * The line under the chat: a green dot and "Connected · Claude Code" when the
 * companion is paired and the agent can run; otherwise a red dot, the reason,
 * and Connect. The token the companion is started with is never shown; it is
 * only in the command that is copied.
 */
export function connectionLine(snapshot: ReturnType<typeof getBridgeSnapshot>, cli: AgentCliStatus | null): { ok: boolean; text: string } {
  const paired = snapshot.status === "paired";
  if (paired && cli?.state === "ready") return { ok: true, text: translateNow("Connected · {name}", { name: cli.name || translateNow("your agent") }) };
  if (!paired) return { ok: false, text: bridgeText(snapshot) };
  return { ok: false, text: `${bridgeText(snapshot)} · ${cliText(cli)}` };
}

export function AgentBridgeChip() {
  const t = useT();
  const snapshot = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);
  const [copied, setCopied] = useState(false);

  useEffect(() => startAgentBridge(), []);
  // Clips are transcribed on their own when Cobble runs as the app, or once an agent is connected and needs the words.
  const paired = snapshot.status === "paired";
  useEffect(() => { if (MANAGED || paired) void import("../services/auto-transcribe").then((module) => module.startAutoTranscribe()); }, [paired]);

  const copy = async () => {
    const ok = MANAGED
      ? await navigator.clipboard?.writeText(agentCommands().claude).then(() => true, () => false)
      : await copyConnectCommand();
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };
  const line = connectionLine(snapshot, cli);

  return (
    <div data-testid="agent-bridge-chip" data-connected={line.ok} data-bridge={snapshot.status} className="cb-conn">
      <span className="cb-dot" data-ok={line.ok} aria-hidden />
      <span className="min-w-0 flex-1 truncate" role="status" title={line.text}>{line.text}</span>
      <code className="sr-only" data-testid="agent-bridge-token">{snapshot.token}</code>
      {!line.ok && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="cb-chip" data-testid="agent-connect" aria-label={t("Connect an agent")}>{t("Connect")}</button>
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
      )}
    </div>
  );
}
