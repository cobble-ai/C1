import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { agentCommands, getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../agent-bridge/client";
import { usePanel } from "../../agent-bridge/agent-panel";
import { startAutoTranscribe } from "../../services/auto-transcribe";
import { clearSkippedSetup, missingSetup, setupDue, setupWanted, skipSetup, SHOW_SETUP, type SetupItem } from "../../services/first-run";
import {
  agreeAndStartSpeechModelPrep,
  defaultSpeechPrepDeps,
  getSpeechPrep,
  speechPrepMessage,
  startSpeechModelPrep,
  subscribeSpeechPrep,
} from "../../services/source-transcripts/speech-model-prep";
import { defaultCompanionDeps } from "../../services/source-transcripts/speech-companion";
import { hostedEditor } from "../../services/hosted";
import { HostedSetup } from "./HostedSetup";

type Agent = "claude" | "codex" | "cursor";
const AGENTS: Record<Agent, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };
/** How long the bridge gets to pair and report its agents before something is called missing. */
const SETTLE_MS = 2_000;

function skillCommand(agent: Agent, root: string): string {
  const home = { claude: "~/.claude/skills", codex: "~/.agents/skills", cursor: "~/.cursor/skills" }[agent];
  const from = /[^\w./-]/.test(root) ? `"${root}/skill"` : `${root || "<your cobble folder>"}/skill`;
  return `mkdir -p ${home} && ln -sfn ${from} ${home}/cobble-first-cut`;
}

function Copyable({ text, label }: { text: string; label: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-start gap-2">
      <pre className="min-w-0 flex-1 select-text overflow-x-auto whitespace-pre-wrap break-all rounded bg-bg px-2 py-1.5 font-mono text-[11px] text-fg">{text}</pre>
      <button
        type="button"
        aria-label={label}
        className="shrink-0 py-1 text-xs text-fg-2 hover:text-fg"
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

function Step({ done, title, id, children }: { done: boolean; title: string; id: SetupItem; children?: React.ReactNode }) {
  const t = useT();
  return (
    <li data-testid={`setup-${id}`} data-done={done} className="rounded-lg border border-border p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <span aria-hidden className={`grid h-5 w-5 place-items-center rounded-full text-[11px] ${done ? "bg-fg text-bg" : "border border-border"}`}>{done ? "✓" : ""}</span>
        <span>{title}</span>
        {done && <span className="sr-only">{t("Done")}</span>}
      </div>
      {!done && children}
    </li>
  );
}

/** The speech model, getting ready in the background. Nothing waits for it. */
function SpeechModelLine() {
  const t = useT();
  const prep = useSyncExternalStore(subscribeSpeechPrep, getSpeechPrep, getSpeechPrep);
  useEffect(() => {
    void startSpeechModelPrep(defaultSpeechPrepDeps(defaultCompanionDeps()));
  }, []);
  return (
    <div className="mt-3 flex items-center gap-2">
      <p data-testid="setup-speech" data-phase={prep.phase} role="status" className="text-xs text-fg-2">{speechPrepMessage(prep)}</p>
      {prep.phase === "ask" && (
        <button type="button" className="shrink-0 text-xs text-fg underline underline-offset-4 hover:text-fg-2" onClick={() => void agreeAndStartSpeechModelPrep(defaultSpeechPrepDeps(defaultCompanionDeps()))}>
          {t("Get it now")}
        </button>
      )}
    </div>
  );
}

/**
 * The setup screen. It looks at the real state first (is an agent reachable through the companion, is the editing skill
 * installed: what the green "Connected" line under the chat is made from) and shows only when one of them is missing.
 * Each item turns green by itself. With nothing missing it never appears, and nothing is asked.
 * Help > Set up Cobble shows it on request, even when everything is fine.
 */
export function SetupScreen({ requested = false }: { requested?: boolean }) {
  // On a real web address the bridge is a downloaded file, so the steps are different (HostedSetup).
  return hostedEditor() ? <HostedSetup /> : <LocalSetup requested={requested} />;
}

/** The same steps, inside the first run's Connect Claude Code screen. */
export function SetupSteps() {
  return hostedEditor() ? <HostedSetup embedded /> : <LocalSetup embedded />;
}

function LocalSetup({ requested = false, embedded = false }: { requested?: boolean; embedded?: boolean }) {
  const t = useT();
  const wanted = setupWanted();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);
  const [settled, setSettled] = useState(false);
  const [forced, setForced] = useState(requested);
  const [hidden, setHidden] = useState(false);
  const [agent, setAgent] = useState<Agent>("claude");

  const active = wanted || forced || embedded;
  useEffect(() => (active ? startAgentBridge() : undefined), [active]);
  useEffect(() => (active ? startAutoTranscribe() : undefined), [active]);
  useEffect(() => {
    if (!wanted) return;
    const timer = window.setTimeout(() => setSettled(true), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [wanted]);
  useEffect(() => {
    const show = () => {
      clearSkippedSetup();
      setHidden(false);
      setForced(true);
    };
    window.addEventListener(SHOW_SETUP, show);
    return () => window.removeEventListener(SHOW_SETUP, show);
  }, []);

  const missing = missingSetup({ status: bridge.status, agents: bridge.agents, skills: bridge.skills, cli });
  // Still pairing is not missing: wait for the companion to answer before saying anything.
  const known = settled && bridge.status !== "connecting";
  // Looked at once per visit: an agent that is closed later does not bring a full screen back over the editing.
  const [looked, setLooked] = useState(false);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!known || looked) return;
    setLooked(true);
    if (setupDue(missing)) setShown(true);
  }, [known, looked, missing]);
  useEffect(() => {
    if (forced) setShown(true);
  }, [forced]);
  const allDone = missing.length === 0;
  useEffect(() => {
    if (!shown || !allDone) return;
    const timer = window.setTimeout(() => {
      setShown(false);
      setForced(false);
    }, forced ? 600_000 : 1_800);
    return () => window.clearTimeout(timer);
  }, [shown, allDone, forced]);

  if (!embedded && (!active || hidden || !shown)) return null;
  const close = () => {
    if (!allDone) skipSetup(missing);
    setHidden(true);
    setShown(false);
    setForced(false);
  };
  const commands = agentCommands();
  const agentName = bridge.agents[0] ?? cli?.name;
  const agentDone = !missing.includes("agent");
  const skillDone = !missing.includes("skill");
  const steps = (
    <>
        <ol className="space-y-3">
          <Step id="agent" done={agentDone} title={agentDone ? (agentName ? t("Your agent is connected ({name})", { name: agentName }) : t("Your agent is connected")) : t("Connect your agent")}>
            <div role="group" aria-label={t("Agent")} className="mt-3 flex gap-3 text-xs">
              {(Object.keys(AGENTS) as Agent[]).map((id) => (
                <button key={id} type="button" aria-pressed={agent === id} className={agent === id ? "text-fg underline underline-offset-4" : "text-fg-2 hover:text-fg"} onClick={() => setAgent(id)}>{AGENTS[id]}</button>
              ))}
            </div>
            <p className="mt-2 text-xs text-fg-2">{agent === "cursor" ? t("Add this to ~/.cursor/mcp.json, then open Cursor’s agent.") : t("Run this in a terminal, then start {agent} in a new window.", { agent: AGENTS[agent] })}</p>
            <Copyable text={commands[agent]} label={t("Copy connect command")} />
            <p className="mt-2 text-xs text-fg-2">{bridge.status === "paired" ? t("Waiting for an agent…") : bridge.status === "refused" ? t("Cobble is open in another tab. Close that one.") : t("Looking for pnpm cobble…")}</p>
          </Step>
          <Step id="skill" done={skillDone} title={skillDone ? t("The editing skill is installed") : t("Add the editing skill")}>
            <p className="mt-3 text-xs text-fg-2">{t("It shows your agent how to cut a reel.")}</p>
            <Copyable text={skillCommand(agent, bridge.root)} label={t("Copy skill command")} />
          </Step>
        </ol>
        <SpeechModelLine />
    </>
  );
  if (embedded) return <div data-testid="setup-screen" data-missing={missing.join(",")} className="text-fg">{steps}</div>;

  return (
    <div data-testid="setup-screen" data-missing={missing.join(",")} role="dialog" aria-label={t("Set up Cobble")} className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg">
      <div className="mx-auto w-full max-w-xl px-6 py-10">
        <h1 className="text-2xl font-semibold">{t("Set up Cobble")}</h1>
        <p className="mb-6 mt-1 text-sm text-fg-2">{allDone ? t("Everything is set up.") : t("Each one turns green by itself.")}</p>
        {steps}
        <Button type="button" variant="secondary" className="mt-6" onClick={close}>{allDone ? t("Continue") : t("Skip for now")}</Button>
      </div>
    </div>
  );
}
