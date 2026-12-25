import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { connectNow, getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../agent-bridge/client";
import { installAgentPanel, usePanel } from "../../agent-bridge/agent-panel";
import { noteProblem } from "../../services/problem-log";
import { SHOW_SETUP } from "../../services/first-run";
import { SomethingWrongLink } from "../connection/ConnectionHelp";
import { Cobble } from "../brand/Cobble";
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
  reachAnyBridge,
} from "../../services/hosted";

const DOWNLOADED_KEY = "cobble-bridge-downloaded";
const SKIPPED_KEY = "cobble-hosted-setup-skipped";

type Os = "unix" | "windows";
type StepId = "browser" | "claude" | "download" | "run";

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
  return <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[13px] ${done ? "bg-fg text-bg" : "border border-border"}`}>{done ? "✓" : ""}</span>;
}

/** One step. Its heading opens it; one is open at a time. */
function Step({ id, n, done, title, open, onOpen, children }: { id: StepId; n: number; done: boolean; title: string; open: boolean; onOpen: (id: StepId) => void; children?: React.ReactNode }) {
  const t = useT();
  return (
    <li data-testid={`hosted-step-${id}`} data-done={done} data-open={open || undefined} className="rounded-lg border border-border px-4">
      <button type="button" className="flex min-h-[52px] w-full items-center gap-2 text-left text-sm font-medium" aria-expanded={open} onClick={() => onOpen(id)}>
        <Check done={done} />
        <span className={open || done ? undefined : "text-fg-2"}>{n}. {title}</span>
        {done && <span className="sr-only">{t("Done")}</span>}
      </button>
      {children && open && <div className="space-y-2 pb-4 pl-7 text-xs text-fg-2">{children}</div>}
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
    window.setTimeout(() => setCopied(false), 6_000);
  };
  return (
    <div className="flex items-start gap-2">
      <pre
        data-testid={testId}
        className="min-w-0 flex-1 select-text overflow-hidden text-ellipsis whitespace-nowrap rounded bg-surface-2 px-3 py-2 font-mono text-[13px] text-fg"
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
        className="cb-btn min-h-[44px] shrink-0"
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
  /** The step the person opened; without one, the first that is not done. */
  /** "I have it": ticked on their word until the bridge has looked. */
  const [haveIt, setHaveIt] = useState(false);
  const [picked, setPicked] = useState<StepId | null>(null);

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
  // Until the bridge runs, nothing can say whether Claude Code is there: that step is passed by the person's own tap.
  useEffect(() => setPicked(null), [step]);
  const current: StepId | null = picked ?? (allDone ? null : !browserOk ? "browser" : step === "missing" || step === "signed-out" ? "claude" : step === "outdated" ? "download" : paired || tried || downloaded || bridge.status === "impostor" || bridge.status === "refused" ? "run" : "claude");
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
    const reached = await reachAnyBridge(bridge.port);
    setUnreachable(!reached);
    if (!reached) noteProblem("bridge-no-answer");
    setPermission(await loopbackPermission());
    connectNow();
  };

  let waiting: string;
  if (step === "outdated") waiting = t("Your bridge is out of date. Download it again, stop the old one with Ctrl+C, and run the command again.");
  else if (step === "connected") waiting = t("Connected · {name}", { name: cli?.name || "Claude Code" });
  else if (step === "looking") waiting = stuck
    ? t("The bridge is running but hasn't found Claude Code. In Terminal, run claude --version. If that fails, install Claude Code (step 1), then run the command again.")
    : t("Bridge running, looking for Claude Code…");
  else if (step === "missing" || step === "signed-out") waiting = t("The bridge is running.");
  // Only once Connect was pressed and didn't pair: some Chrome profiles report "denied" for a site that still reaches
  // the bridge (prompt 22's stranger test paired by itself under that answer).
  else if (permission === "denied" && tried && unreachable) waiting = t("Chrome is blocking me. Click the icon left of the address bar, open Site settings, allow Local network access, then reload.");
  else if (bridge.status === "impostor") waiting = t("An older bridge is still running, so I left it alone. Copy the command, run it in a new Terminal window, then press Connect.");
  else if (bridge.status === "refused") waiting = t("Cobble is open in another tab. Close that one.");
  else if (tried && unreachable) waiting = t("No answer yet. Is that window still open?");
  // "The command above" is there only while its step is open; before that, waiting is all there is to do.
  else if (stuck && current === "run") waiting = t("No bridge yet. Copy the command above, paste it in Terminal, keep that window open, then press Connect.");
  else waiting = t("Waiting for the bridge…");

  let agentLine = t("Sign in there. Cobble never asks for your login.");
  let fixLine = "";
  if (step === "signed-out") {
    agentLine = t("It isn't signed in. Paste this in Terminal and sign in.");
    fixLine = "claude";
  } else if (step === "missing") {
    agentLine = t("It isn't here yet. Paste this in Terminal, then sign in with claude.");
    fixLine = CLAUDE_INSTALL_LINE;
  }

  let n = 0;
  const steps = (
    <>
        <ol className="space-y-3">
          {!browserOk && (
            <Step id="browser" open={current === "browser"} onOpen={setPicked} n={++n} done={false} title={t("Use Chrome or Edge")}>
              <p>{kind === "safari" ? t("Safari blocks the connection to your computer, so the agent can't work here. Open this page in Chrome or Edge.") : t("Cobble's connection to your computer is tested in Chrome and Edge only. Open this page in one of them.")}</p>
            </Step>
          )}
          <Step id="claude" open={current === "claude"} onOpen={setPicked} n={++n} done={agentOk || (haveIt && step !== "missing" && step !== "signed-out")} title={agentOk ? t("Claude Code is ready") : t("Install Claude Code")}>
            {!agentOk && (
              <>
                <p data-testid="hosted-agent-line">{agentLine}</p>
                {fixLine && <CopyLine testId="hosted-fix" text={fixLine} label={t("Copy")} />}
                {(step === "missing" || step === "signed-out") && <Button type="button" variant="secondary" data-testid="hosted-check" onClick={() => checkCli()}>{t("Check again")}</Button>}
                {!fixLine && <a className="inline-flex min-h-[44px] items-center text-fg underline underline-offset-4" href={CLAUDE_CODE_INSTALL_URL} target="_blank" rel="noreferrer">{t("Claude Code install page")}</a>}
                {step !== "missing" && step !== "signed-out" && <Button type="button" className="ml-4" data-testid="hosted-have-it" onClick={() => { setHaveIt(true); setPicked(downloadDone ? "run" : "download"); }}>{t("I have it")}</Button>}
              </>
            )}
          </Step>
          <Step id="download" open={current === "download"} onOpen={setPicked} n={++n} done={downloadDone} title={t("Download the bridge")}>
            {!bridgeOk && (
              <>
                <p>{t("A small file that lets this page talk to Claude on your computer.")}</p>
                <a
                  data-testid="hosted-download"
                  className="inline-flex min-h-[44px] items-center text-fg underline underline-offset-4"
                  href={BRIDGE_URL}
                  download={BRIDGE_FILE}
                  onClick={() => {
                    store(DOWNLOADED_KEY);
                    setDownloaded(true);
                    setPicked("run");
                  }}
                >
                  {t("Download {file}", { file: BRIDGE_FILE })}
                </a>
                <p>{t("Needs Node.js 22 or newer.")} <a className="text-fg underline underline-offset-4" href={NODE_URL} target="_blank" rel="noreferrer">{t("Get Node.js")}</a></p>
                {sha && <details><summary className="min-h-[32px] cursor-pointer">{t("Check the file")}</summary><p className="break-all font-mono text-[13px]" data-testid="hosted-sha">SHA-256 {sha}</p></details>}
              </>
            )}
          </Step>
          <Step id="run" open={current === "run"} onOpen={setPicked} n={++n} done={bridgeOk} title={t("Run one command")}>
            {!bridgeOk && (
              <>
                <p>{os === "windows" ? t("Paste this in PowerShell. Keep that window open.") : t("Paste this in Terminal. Keep that window open.")}</p>
                <CopyLine testId={`hosted-command-${os}`} text={commands[os]} shown={maskToken(commands[os], bridge.token)} label={t("Copy the command")} />
                {!tried && <p>{t("Chrome asks to reach your computer: click Allow.")}</p>}
                <div className="flex items-center gap-4">
                  <Button type="button" data-testid="hosted-connect" onClick={() => void connect()}>{t("Connect")}</Button>
                  <button type="button" data-testid="hosted-os" className="min-h-[44px] underline underline-offset-4 hover:text-fg" onClick={() => setOs(os === "unix" ? "windows" : "unix")}>{os === "unix" ? t("On Windows?") : t("On a Mac?")}</button>
                </div>
              </>
            )}
          </Step>
        </ol>
        {/* The plain wait is only said beside its command; anything else always shows. */}
        <p role="status" data-testid="hosted-status" data-state={bridge.status} data-step={step} data-stuck={stuck || undefined} data-permission={permission}
          className={step === "waiting" && !tried && current !== "run" && bridge.status !== "impostor" && bridge.status !== "refused" ? "sr-only" : "mt-4 text-[13px] text-fg-2"}>{waiting}</p>
    </>
  );
  if (embedded) return <div data-testid="hosted-setup" data-done={allDone} className="text-fg">{steps}</div>;
  return (
    <div data-testid="hosted-setup" data-done={allDone} role="dialog" aria-label={t("Set up Cobble")} className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg">
      <div className="mx-auto w-full max-w-xl px-6 py-10">
        <Cobble size={84} place="setup" />
        <h1 className="cb-display mt-4 text-3xl">{closing ? t("All set") : t("Wake me up")}</h1>
        <p className="mb-6 mt-2 text-sm text-fg-2">{closing ? "" : t("I think with your own Claude, on your own computer.")}</p>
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
        {!allDone && <SomethingWrongLink />}
      </div>
    </div>
  );
}
