/**
 * What to do when Claude can't work: the steps to install it or sign in, the restart line for an old bridge, and the
 * card a request that stopped leaves. One place, so Home, Plan, the editor and Setup say the same thing.
 */
import { useState, useSyncExternalStore } from "react";
import { Check, CircleAlert, Copy, CornerDownRight, RotateCcw } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { usePanel, type RunCard } from "../../agent-bridge/agent-panel";
import { SHOW_SETUP } from "../../services/first-run";
import { CLAUDE_INSTALL_LINE, hostedEditor } from "../../services/hosted";
import { canTryAgain, notReadyWords, problemWords, startAgainWords, type PlainProblem } from "../../services/plain-errors";
import { openProblemReport } from "../../services/problem-log";
import "./connection-help.css";

const openSetup = () => window.dispatchEvent(new Event(SHOW_SETUP));

/** The quiet way to the report, under an error. */
export function SomethingWrongLink() {
  const t = useT();
  return <button type="button" className="cb-help-link" data-testid="something-wrong" onClick={openProblemReport}>{t("Something wrong?")}</button>;
}

function Command({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <span className="cb-help-command">
      <code title={text}>{text}</code>
      <button
        type="button"
        className="cb-help-btn"
        aria-label={copied ? t("Copied") : t("Copy")}
        onClick={() => void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1200); }, () => undefined)}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? t("Copied") : t("Copy")}
      </button>
    </span>
  );
}

/** What to do when no agent can be started: the real commands, in order. */
export function FixSteps({ said = false }: { /** The card above already says what is missing. */ said?: boolean }) {
  const t = useT();
  const cli = usePanel((state) => state.cli);
  const check = usePanel((state) => state.check);
  if (!cli || cli.state === "ready" || cli.state === "checking") return null;
  const codex = cli.kind === "codex";
  return (
    <div data-testid="agent-panel-fix" className="cb-help">
      {!said && <p className="cb-help-words"><CircleAlert aria-hidden />
        <span>{cli.state === "missing" ? t("Claude Code isn't installed yet") : cli.name ? t("{name} is not signed in", { name: cli.name }) : t("Claude Code isn't signed in")}</span>
      </p>}
      <ol>
        {cli.state === "missing" && <>
          <li>{t("Paste this in Terminal")}<Command text={CLAUDE_INSTALL_LINE} /></li>
          <li>{t("Then this, and sign in")}{/* i18n-ignore: a command */}<Command text="claude" /></li>
          <li className="cb-help-other"><details><summary>{t("Or use Codex")}</summary><Command text="npm install -g @openai/codex" /><Command text="codex login" /></details></li>
        </>}
        {cli.state === "signed-out" && <li>{t("Paste this in Terminal, and sign in")}<Command text={codex ? "codex login" : "claude"} /></li>}
      </ol>
      <button type="button" data-testid="agent-panel-check" className="cb-help-btn" onClick={check}>{t("Check again")}</button>
    </div>
  );
}

/** The one line for a stale bridge, with Restart. Shown before a run, and when a tool was refused in one. */
export function RestartLine() {
  const t = useT();
  const restart = usePanel((state) => state.restart);
  const busy = usePanel((state) => Boolean(state.running()));
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const hosted = hostedEditor();
  const coming = restart === "asked" || bridge.status !== "paired";
  return (
    <div className="cb-help" data-testid="bridge-restart-line" role="status">
      <p className="cb-help-words"><span>{hosted ? t("Cobble updated, so the bridge needs the new version too.") : t("Cobble updated. Restart the bridge to carry on.")}</span></p>
      {hosted ? (
        <button type="button" className="cb-help-btn" data-testid="bridge-restart-setup" onClick={openSetup}>{t("Show me how")}</button>
      ) : restart === "manual" ? (
        <p className="cb-help-quiet" data-testid="bridge-restart-manual">{startAgainWords(bridge.managed)}</p>
      ) : (
        <button type="button" className="cb-help-btn" data-testid="bridge-restart" disabled={coming || busy} onClick={() => usePanel.getState().restartBridge()}>
          <RotateCcw aria-hidden /> {coming ? t("Restarting…") : t("Restart")}
        </button>
      )}
    </div>
  );
}

/** Why nothing can be sent now, in plain words; null when it can. */
export function useNotReady(): string | null {
  const cli = usePanel((state) => state.cli);
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  return notReadyWords({ status: bridge.status, cli });
}

/** Said over the box when a message could not go. What they typed stays in the box. */
export function WhyLine({ words }: { words: string }) {
  return <p className="cb-help-why" role="alert" data-testid="agent-panel-why"><CircleAlert aria-hidden />{words}</p>;
}

/** A request that stopped: what happened, what to do, and one button that does it. Never the raw text. */
export function ProblemCard({ card, problem }: { card: RunCard; problem: PlainProblem }) {
  const t = useT();
  const cli = usePanel((state) => state.cli);
  const busy = usePanel((state) => Boolean(state.running()));
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const blocked = useNotReady();
  const steps = bridge.status === "paired" && (cli?.state === "signed-out" || cli?.state === "missing");
  const again = !card.apply && !card.fromTerminal && canTryAgain(problem.kind);
  const aboutClaude = !/codex/i.test(card.agent) || problem.kind === "connection-lost" || problem.kind === "reloaded";
  return (
    <div className="cb-help" data-testid="agent-card-problem" data-kind={problem.kind} role="alert">
      <p className="cb-help-words"><CircleAlert aria-hidden />
        <span>{aboutClaude ? problemWords(problem) : t("Codex stopped with an error. Check it in Terminal, then try again. You can still edit by hand.")}</span>
      </p>
      {steps && <FixSteps said={problem.kind === "signed-out" || problem.kind === "missing"} />}
      <div className="cb-help-row">
        {bridge.status !== "paired"
          ? <button type="button" className="cb-help-btn" data-testid="agent-card-connect" onClick={openSetup}>{t("Connect Claude")}</button>
          : again && !blocked && (card.sessionId
            ? <button type="button" className="cb-help-btn" data-testid="agent-card-continue" disabled={busy} onClick={() => usePanel.getState().continueRun(card.id)}><CornerDownRight aria-hidden /> {t("Continue")}</button>
            : <button type="button" className="cb-help-btn" data-testid="agent-card-again" disabled={busy} onClick={() => usePanel.getState().retry(card.id, { keep: true })}><RotateCcw aria-hidden /> {t("Try again")}</button>)}
        <SomethingWrongLink />
      </div>
    </div>
  );
}
