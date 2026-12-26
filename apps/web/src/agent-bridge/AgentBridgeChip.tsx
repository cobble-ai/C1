import { useEffect, useState, useSyncExternalStore } from "react";
import { Check, Copy, Download, RotateCcw } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@openreel/ui";
import type { AgentCliStatus } from "@openreel/agent-bridge/protocol";
import { useT } from "@openreel/i18n/react";
import { translateNow } from "@openreel/i18n/translate";
import { agentCommands, MANAGED, copyConnectCommand, getBridgeSnapshot, rotateBridgeToken, startAgentBridge, subscribeBridge } from "./client";
import { usePanel } from "./agent-panel";
import { BRIDGE_FILE, BRIDGE_URL, bridgeCommands, hostedEditor } from "../services/hosted";
import { connectWords, startAgainWords } from "../services/plain-errors";
import { FixSteps } from "../components/connection/ConnectionHelp";
import { SHOW_SETUP } from "../services/first-run";

const STATUS: Record<ReturnType<typeof getBridgeSnapshot>["status"], string> = {
  offline: "No agent connected",
  connecting: "Connecting",
  paired: "Paired",
  refused: "Not connected. Restart the connection.",
  impostor: "Something else is using the connection port. Nothing was sent to it.",
};

function bridgeText(snapshot: ReturnType<typeof getBridgeSnapshot>): string {
  if (!snapshot.managed) return translateNow(snapshot.status === "impostor" && hostedEditor() ? "Found a bridge that belongs to another tab" : STATUS[snapshot.status]);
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
export function connectionLine(snapshot: ReturnType<typeof getBridgeSnapshot>, cli: AgentCliStatus | null): { ok: boolean; text: string; outdated?: true } {
  const paired = snapshot.status === "paired";
  // An older bridge refuses the editor's newer tools, so nothing works until it is restarted.
  if (paired && snapshot.outdated) return { ok: false, outdated: true, text: translateNow("Your Cobble bridge is out of date. Restart it") };
  if (paired && cli?.state === "ready") return { ok: true, text: translateNow("Connected · {name}", { name: cli.name || translateNow("your agent") }) };
  if (!paired) return { ok: false, text: bridgeText(snapshot) };
  return { ok: false, text: `${bridgeText(snapshot)} · ${cliText(cli)}` };
}

/** `compact`: the header pill ("● Claude Code", or Connect / Restart the bridge), prompt 20. */
export function AgentBridgeChip({ compact = false }: { compact?: boolean } = {}) {
  const t = useT();
  const snapshot = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);
  const [copied, setCopied] = useState(false);

  useEffect(() => startAgentBridge(), []);
  // Clips are transcribed on their own when Cobble runs as the app, or once an agent is connected and needs the words.
  const paired = snapshot.status === "paired";
  useEffect(() => { if (MANAGED || paired) void import("../services/auto-transcribe").then((module) => module.startAutoTranscribe()); if (MANAGED || paired) void import("../services/shots/shot-log").then((module) => module.startShotLog()); }, [paired]);

  const copy = async () => {
    const ok = MANAGED
      ? await navigator.clipboard?.writeText(agentCommands().claude).then(() => true, () => false)
      : await copyConnectCommand();
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };
  const line = connectionLine(snapshot, cli);
  // Paired, but Claude Code is missing or signed out: the button says that, and what opens is how to fix it.
  const broken = paired && (cli?.state === "signed-out" || cli?.state === "missing");
  const needs = broken ? connectWords(cli, true) : t("Connect");
  const hosted = hostedEditor();
  // The command that starts this tab's bridge again: the same one Connect copies, or the hosted file's command.
  const copyRestart = async () => {
    const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "";
    const hostedCommands = hosted ? bridgeCommands({ token: snapshot.token, origin: window.location.origin, port: snapshot.port }) : null;
    const ok = hostedCommands
      ? await navigator.clipboard?.writeText(/win/i.test(platform) ? hostedCommands.windows : hostedCommands.unix).then(() => true, () => false)
      : await copyConnectCommand();
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  // On a web address every way to connect is the one hosted setup (download, one command, Connect), prompt 22.
  if (hosted && !snapshot.managed && !line.ok) {
    return (
      <div data-testid="agent-bridge-chip" data-connected={false} data-bridge={snapshot.status} data-compact={compact || undefined} className="cb-conn">
        <span className="cb-dot" data-ok={false} aria-hidden />
        {compact
          ? <span className="sr-only" role="status">{line.text}</span>
          : <span className="min-w-0 flex-1 truncate" role="status" title={line.text}>{line.text}</span>}
        <button
          type="button"
          className="cb-chip"
          data-tall
          data-testid={line.outdated ? "agent-restart" : "agent-connect"}
          aria-label={line.outdated ? t("Restart the bridge") : needs !== t("Connect") ? needs : t("Connect an agent")}
          onClick={() => window.dispatchEvent(new Event(SHOW_SETUP))}
        >
          {line.outdated ? t("Restart the bridge") : needs}
        </button>
      </div>
    );
  }

  return (
    <div data-testid="agent-bridge-chip" data-connected={line.ok} data-bridge={snapshot.status} data-compact={compact || undefined} className="cb-conn">
      <span className="cb-dot" data-ok={line.ok} aria-hidden />
      {compact
        ? <><span className="sr-only" role="status">{line.text}</span>{line.ok && <span className="min-w-0 truncate" aria-hidden title={line.text}>{cli?.name?.replace(/ Code$/, "") ?? line.text}</span>}</>
        : <span className="min-w-0 flex-1 truncate" role="status" title={line.text}>{line.text}</span>}
      {line.outdated && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="cb-chip" data-tall data-testid="agent-restart">{t("Restart the bridge")}</button>
          </PopoverTrigger>
          <PopoverContent side={compact ? "bottom" : "top"} align="end" className="flex w-[280px] flex-col gap-3 rounded-panel p-4">
            {snapshot.managed ? (
              <>
                <p className="text-ui-xs text-fg-2">{t("Stop Cobble in its terminal with Ctrl+C, then run it again:")}</p>
                {/* i18n-ignore: a command, typed as it is in every language */}
                <code data-testid="agent-restart-command" className="text-ui-xs text-fg">pnpm cobble</code>
              </>
            ) : (
              <>
                <p className="text-ui-xs text-fg-2">{hosted
                  ? t("Download the bridge again, stop the old one with Ctrl+C, then paste the command in the same window.")
                  : t("Stop the bridge with Ctrl+C in its terminal, then paste this command there.")}</p>
                {hosted && (
                  <a className="cb-btn" data-primary data-testid="agent-restart-download" href={BRIDGE_URL} download={BRIDGE_FILE}>
                    <Download aria-hidden />{t("Download the bridge")}
                  </a>
                )}
                <button type="button" className="cb-btn" data-primary={hosted ? undefined : true} data-quiet={hosted ? true : undefined} onClick={() => void copyRestart()}>
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? t("Copied") : t("Copy restart command")}
                </button>
              </>
            )}
          </PopoverContent>
        </Popover>
      )}
      {!line.ok && !line.outdated && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="cb-chip" data-tall data-testid="agent-connect" aria-label={paired && needs !== t("Connect") ? needs : t("Connect an agent")}>{needs}</button>
          </PopoverTrigger>
          <PopoverContent side={compact ? "bottom" : "top"} align="end" className="flex w-[280px] flex-col gap-3 rounded-panel p-4">
            {broken ? <FixSteps />
              : snapshot.status === "refused" && snapshot.managed ? <p className="text-ui-xs text-fg-2">{t("Cobble is open in another tab. Close that one.")}</p>
                : snapshot.managed && !paired ? <><h2 className="text-ui-sm font-semibold text-fg">{t("Cobble's bridge isn't running")}</h2><p className="text-ui-xs text-fg-2">{startAgainWords(true)}</p></>
                  : <>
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
            </>}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
