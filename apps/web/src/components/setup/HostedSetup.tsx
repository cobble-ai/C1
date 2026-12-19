import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { connectNow, getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../agent-bridge/client";
import { installAgentPanel, usePanel } from "../../agent-bridge/agent-panel";
import { SHOW_SETUP } from "../../services/first-run";
import {
  BRIDGE_FILE,
  BRIDGE_SHA_URL,
  BRIDGE_URL,
  CLAUDE_CODE_INSTALL_URL,
  NODE_URL,
  bridgeCommands,
  browserCanReachBridge,
  browserKind,
  loopbackPermission,
  reachBridge,
} from "../../services/hosted";

const DOWNLOADED_KEY = "cobble-bridge-downloaded";
const SKIPPED_KEY = "cobble-hosted-setup-skipped";

type Os = "unix" | "windows";

function guessOs(): Os {
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "";
  return /win/i.test(platform) ? "windows" : "unix";
}

function stored(key: string, area: Storage = localStorage): boolean {
  try {
    return area.getItem(key) === "1";
  } catch {
    return false;
  }
}

function store(key: string, area: Storage = localStorage): void {
  try {
    area.setItem(key, "1");
  } catch {
    // Not kept.
  }
}

function Check({ done }: { done: boolean }) {
  return <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] ${done ? "bg-fg text-bg" : "border border-border"}`}>{done ? "✓" : ""}</span>;
}

function Step({ id, n, done, title, children }: { id: string; n: number; done: boolean; title: string; children?: React.ReactNode }) {
  const t = useT();
  return (
    <li data-testid={`hosted-step-${id}`} data-done={done} className="rounded-lg border border-border p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Check done={done} />
        <span>{n}. {title}</span>
        {done && <span className="sr-only">{t("Done")}</span>}
      </div>
      {children && <div className="mt-2 space-y-2 pl-7 text-xs text-fg-2">{children}</div>}
    </li>
  );
}

function CopyLine({ text, label, testId }: { text: string; label: string; testId: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2">
      <pre data-testid={testId} className="min-w-0 flex-1 select-text overflow-x-auto whitespace-pre-wrap break-all rounded bg-bg px-2 py-1.5 font-mono text-[11px] text-fg">{text}</pre>
      <button
        type="button"
        aria-label={label}
        className="min-h-[44px] shrink-0 px-2 text-xs text-fg-2 hover:text-fg focus-visible:outline focus-visible:outline-2"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          }, () => undefined);
        }}
      >
        {copied ? t("Copied") : t("Copy")}
      </button>
    </div>
  );
}

/**
 * The setup screen on the hosted editor (a real web address): the bridge is one file the person downloads and runs
 * with one command. Four steps, each ticked by itself: the browser (only shown when it cannot reach the bridge),
 * Claude Code (installed and signed in on their own computer, never in Cobble), the download, and the command.
 * Then it waits for the bridge, and explains Chrome's permission prompt for reaching this computer.
 */
/** `embedded`: only the steps, inside the first run's Connect screen (no overlay, no close button of its own). */
export function HostedSetup({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);
  const checkCli = usePanel((state) => state.check);
  const [kind] = useState(browserKind);
  const [os, setOs] = useState<Os>(guessOs);
  const [downloaded, setDownloaded] = useState(() => stored(DOWNLOADED_KEY));
  const [sha, setSha] = useState("");
  const [permission, setPermission] = useState<"granted" | "denied" | "prompt">("prompt");
  const [tried, setTried] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [hidden, setHidden] = useState(() => stored(SKIPPED_KEY, sessionStorage));
  const [closing, setClosing] = useState(false);

  useEffect(() => startAgentBridge(), []);
  // The panel's store hears which agent the bridge found; on Home the editor's panel is not there to listen yet.
  useEffect(() => installAgentPanel(), []);
  useEffect(() => {
    void fetch(BRIDGE_SHA_URL, { cache: "no-store" })
      .then((response) => (response.ok ? response.text() : ""))
      .then((text) => setSha(/^[0-9a-f]{64}/.exec(text.trim())?.[0] ?? ""))
      .catch(() => setSha(""));
    void loopbackPermission().then(setPermission);
  }, []);
  useEffect(() => {
    const show = () => setHidden(false);
    window.addEventListener(SHOW_SETUP, show);
    return () => window.removeEventListener(SHOW_SETUP, show);
  }, []);
  const paired = bridge.status === "paired";
  useEffect(() => {
    if (paired && cli?.state !== "ready") checkCli();
  }, [paired, checkCli]); // eslint-disable-line react-hooks/exhaustive-deps

  const browserOk = browserCanReachBridge(kind);
  const agentOk = paired && (cli?.state === "ready" || bridge.agents.length > 0);
  const downloadDone = downloaded || paired;
  const allDone = browserOk && agentOk && paired;
  useEffect(() => {
    if (!allDone) return;
    setClosing(true);
    const timer = window.setTimeout(() => setHidden(true), 1_800);
    return () => window.clearTimeout(timer);
  }, [allDone]);

  if (hidden && !embedded) return null;

  const origin = window.location.origin;
  const commands = bridgeCommands({ token: bridge.token, origin, port: bridge.port });
  const connect = async () => {
    setTried(true);
    // From the click: Chrome shows its prompt for the first request to this computer made from a user gesture.
    const reached = await reachBridge(bridge.port);
    setUnreachable(!reached);
    setPermission(await loopbackPermission());
    connectNow();
  };

  let waiting: string;
  if (paired) waiting = t("Connected to the bridge on your computer.");
  else if (permission === "denied") waiting = t("Chrome is blocking this site from reaching your computer. Click the icon at the left of the address bar, open Site settings, set Local network access (or Loopback network) to Allow, then reload this page.");
  else if (bridge.status === "impostor") waiting = t("Something else answered on the bridge's port, or the bridge was started from another tab. Stop it (Ctrl+C in its window) and run the command above again.");
  else if (bridge.status === "refused") waiting = t("Cobble is open in another tab. Close that one.");
  else if (tried && unreachable) waiting = t("The bridge isn't answering. Check its window says it is running, then press Connect again.");
  else waiting = t("Waiting for the bridge…");

  let agentLine = t("Install it from its official page and sign in there. Cobble never asks for your Claude login.");
  if (paired && cli?.state === "signed-out") agentLine = t("Claude Code is installed but not signed in. Open a terminal, type claude, press Enter and sign in. Then press Connect again.");
  else if (paired && cli?.state === "missing") agentLine = t("The bridge did not find Claude Code on this computer. Install it, open a new terminal, run the command again.");

  let n = 0;
  const steps = (
        <ol className="space-y-3">
          {!browserOk && (
            <Step id="browser" n={++n} done={false} title={t("Use Chrome or Edge")}>
              <p>{kind === "safari" ? t("Safari blocks the connection to your computer, so the agent can't work here. Open this page in Chrome or Edge.") : t("Cobble's connection to your computer is tested in Chrome and Edge only. Open this page in one of them.")}</p>
            </Step>
          )}
          <Step id="claude" n={++n} done={agentOk} title={agentOk ? t("Claude Code is ready") : t("Install Claude Code")}>
            {!agentOk && (
              <>
                <p>{agentLine}</p>
                <a className="inline-flex min-h-[44px] items-center text-fg underline underline-offset-4" href={CLAUDE_CODE_INSTALL_URL} target="_blank" rel="noreferrer">{t("Claude Code install page")}</a>
              </>
            )}
          </Step>
          <Step id="download" n={++n} done={downloadDone} title={t("Download the bridge")}>
            {!paired && (
              <>
                <a
                  data-testid="hosted-download"
                  className="inline-flex min-h-[44px] items-center text-fg underline underline-offset-4"
                  href={BRIDGE_URL}
                  download={BRIDGE_FILE}
                  onClick={() => {
                    store(DOWNLOADED_KEY);
                    setDownloaded(true);
                  }}
                >
                  {t("Download {file}", { file: BRIDGE_FILE })}
                </a>
                <p>{t("It needs Node.js 22 or newer.")} <a className="text-fg underline underline-offset-4" href={NODE_URL} target="_blank" rel="noreferrer">{t("Get Node.js")}</a></p>
                {sha && <p className="break-all font-mono text-[10px]" data-testid="hosted-sha">SHA-256 {sha}</p>}
              </>
            )}
          </Step>
          <Step id="run" n={++n} done={paired} title={t("Run one command")}>
            {!paired && (
              <>
                <div role="group" aria-label={t("Your computer")} className="flex gap-3">
                  <button type="button" aria-pressed={os === "unix"} className={`min-h-[44px] ${os === "unix" ? "text-fg underline underline-offset-4" : "hover:text-fg"}`} onClick={() => setOs("unix")}>{t("Mac or Linux (Terminal)")}</button>
                  <button type="button" aria-pressed={os === "windows"} className={`min-h-[44px] ${os === "windows" ? "text-fg underline underline-offset-4" : "hover:text-fg"}`} onClick={() => setOs("windows")}>{t("Windows (PowerShell)")}</button>
                </div>
                <p>{os === "windows" ? t("Open PowerShell, paste this and press Enter. Keep the window open while you use Cobble.") : t("Open Terminal, paste this and press Enter. Keep the window open while you use Cobble.")}</p>
                <CopyLine testId={`hosted-command-${os}`} text={commands[os]} label={t("Copy the command")} />
                <p>{t("If you saved the file somewhere other than Downloads, go to that folder first.")}</p>
                <p>{t("Chrome will ask to let this site talk to the bridge on your computer. Click Allow.")}</p>
                <Button type="button" data-testid="hosted-connect" onClick={() => void connect()}>{t("Connect")}</Button>
              </>
            )}
            <p role="status" data-testid="hosted-status" data-state={bridge.status} data-permission={permission}>{waiting}</p>
          </Step>
        </ol>
  );
  if (embedded) return <div data-testid="hosted-setup" data-done={allDone} className="text-fg">{steps}</div>;
  return (
    <div data-testid="hosted-setup" data-done={allDone} role="dialog" aria-label={t("Set up Cobble")} className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg">
      <div className="mx-auto w-full max-w-xl px-6 py-10">
        <h1 className="text-2xl font-semibold">{t("Set up Cobble")}</h1>
        <p className="mb-6 mt-1 text-sm text-fg-2">{closing ? t("Everything is set up.") : t("Cobble's agent runs on your computer, with your own Claude Code. Each step turns green by itself.")}</p>
        {steps}
        <Button
          type="button"
          variant="secondary"
          className="mt-6"
          onClick={() => {
            if (!allDone) store(SKIPPED_KEY, sessionStorage);
            setHidden(true);
          }}
        >
          {allDone ? t("Continue") : t("Skip for now")}
        </Button>
      </div>
    </div>
  );
}
