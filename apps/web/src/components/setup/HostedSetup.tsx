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
  CLAUDE_INSTALL_LINE,
  CONNECT_STUCK_MS,
  NODE_URL,
  bridgeCommands,
  browserCanReachBridge,
  browserKind,
  connectStep,
  loopbackPermission,
  maskToken,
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

/**
 * A command and its Copy button. `shown` is what the page says (the pairing token masked); `text` is what goes on the
 * clipboard, from the button or from selecting and copying by hand. "Command copied" is announced.
 */
function CopyLine({ text, shown = text, label, testId }: { text: string; shown?: string; label: string; testId: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const done = () => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="flex items-start gap-2">
      <pre
        data-testid={testId}
        className="min-w-0 flex-1 select-text overflow-x-auto whitespace-pre-wrap break-all rounded bg-bg px-2 py-1.5 font-mono text-[11px] text-fg"
        onCopy={(event) => {
          event.preventDefault();
          event.clipboardData.setData("text/plain", text);
          done();
        }}
      >
        {shown}
      </pre>
      <button
        type="button"
        aria-label={label}
        data-testid={`${testId}-copy`}
        className="min-h-[44px] shrink-0 px-2 text-xs text-fg-2 hover:text-fg focus-visible:outline focus-visible:outline-2"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(done, () => undefined);
        }}
      >
        {copied ? t("Copied") : t("Copy")}
      </button>
      <span className="sr-only" role="status">{copied ? t("Command copied") : ""}</span>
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
  const step = connectStep({ status: bridge.status, agents: bridge.agents, outdated: bridge.outdated, cli });
  // How long this step has lasted: after CONNECT_STUCK_MS on "waiting" or "looking", say what is missing.
  const [stepSince, setStepSince] = useState(Date.now);
  const [now, setNow] = useState(Date.now);
  useEffect(() => setStepSince(Date.now()), [step]);
  useEffect(() => {
    if (step !== "waiting" && step !== "looking") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [step]);
  const stuck = now - stepSince >= CONNECT_STUCK_MS;

  const browserOk = browserCanReachBridge(kind);
  const agentOk = step === "connected";
  const bridgeOk = paired && step !== "outdated";
  const downloadDone = (downloaded || paired) && step !== "outdated";
  const allDone = browserOk && agentOk;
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
  if (step === "outdated") waiting = t("Your bridge is out of date. Download it again, stop the old one with Ctrl+C, and run the command again.");
  else if (step === "connected") waiting = t("Connected · {name}", { name: cli?.name || "Claude Code" });
  else if (step === "looking") waiting = stuck
    ? t("The bridge is running but hasn't found Claude Code. In Terminal, run claude --version. If that fails, install Claude Code (step 1), then run the command again.")
    : t("Bridge running, looking for Claude Code…");
  else if (step === "missing" || step === "signed-out") waiting = t("Bridge running. Claude Code isn't installed or signed in: see step 1.");
  // Only once Connect was pressed and didn't pair: some Chrome profiles report "denied" for a site that still reaches
  // the bridge (prompt 22's stranger test paired by itself under that answer).
  else if (permission === "denied" && tried) waiting = t("Chrome is blocking this site from reaching your computer. Click the icon at the left of the address bar, open Site settings, set Local network access (or Loopback network) to Allow, then reload this page.");
  else if (bridge.status === "impostor") waiting = t("Something else answered on the bridge's port, or the bridge was started from another tab. Stop it (Ctrl+C in its window) and run the command above again.");
  else if (bridge.status === "refused") waiting = t("Cobble is open in another tab. Close that one.");
  else if (tried && unreachable) waiting = t("The bridge isn't answering. Check its window says it is running, then press Connect again.");
  else if (stuck) waiting = t("No bridge yet. Copy the command above, paste it in Terminal, keep that window open, then press Connect.");
  else waiting = t("Waiting for the bridge…");

  let agentLine = t("Install it from its official page and sign in there. Cobble never asks for your Claude login.");
  let fixLine = "";
  if (step === "signed-out") {
    agentLine = t("Claude Code isn't signed in. Open Terminal, type claude, press Enter and sign in. Then press Check again.");
    fixLine = "claude";
  } else if (step === "missing") {
    agentLine = t("Claude Code isn't installed. Paste this line in Terminal, sign in with claude, then press Check again.");
    fixLine = CLAUDE_INSTALL_LINE;
  }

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
                <p data-testid="hosted-agent-line">{agentLine}</p>
                {fixLine && <CopyLine testId="hosted-fix" text={fixLine} label={t("Copy")} />}
                {(step === "missing" || step === "signed-out") && <Button type="button" variant="secondary" data-testid="hosted-check" onClick={() => checkCli()}>{t("Check again")}</Button>}
                <a className="inline-flex min-h-[44px] items-center text-fg underline underline-offset-4" href={CLAUDE_CODE_INSTALL_URL} target="_blank" rel="noreferrer">{t("Claude Code install page")}</a>
              </>
            )}
          </Step>
          <Step id="download" n={++n} done={downloadDone} title={t("Download the bridge")}>
            {!bridgeOk && (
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
          <Step id="run" n={++n} done={bridgeOk} title={t("Run one command")}>
            {!bridgeOk && (
              <>
                <div role="group" aria-label={t("Your computer")} className="flex gap-3">
                  <button type="button" aria-pressed={os === "unix"} className={`min-h-[44px] ${os === "unix" ? "text-fg underline underline-offset-4" : "hover:text-fg"}`} onClick={() => setOs("unix")}>{t("Mac or Linux (Terminal)")}</button>
                  <button type="button" aria-pressed={os === "windows"} className={`min-h-[44px] ${os === "windows" ? "text-fg underline underline-offset-4" : "hover:text-fg"}`} onClick={() => setOs("windows")}>{t("Windows (PowerShell)")}</button>
                </div>
                <p>{os === "windows" ? t("Open PowerShell, paste this and press Enter. Keep the window open while you use Cobble.") : t("Open Terminal, paste this and press Enter. Keep the window open while you use Cobble.")}</p>
                <CopyLine testId={`hosted-command-${os}`} text={commands[os]} shown={maskToken(commands[os], bridge.token)} label={t("Copy the command")} />
                <p>{t("If you saved the file somewhere other than Downloads, go to that folder first.")}</p>
                <p>{t("Chrome will ask to let this site talk to the bridge on your computer. Click Allow.")}</p>
                <Button type="button" data-testid="hosted-connect" onClick={() => void connect()}>{t("Connect")}</Button>
              </>
            )}
            <p role="status" data-testid="hosted-status" data-state={bridge.status} data-step={step} data-stuck={stuck || undefined} data-permission={permission}>{waiting}</p>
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
