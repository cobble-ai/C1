import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { agentCommands, getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../agent-bridge/client";
import { useRouter } from "../../hooks/use-router";
import { startAutoTranscribe } from "../../services/auto-transcribe";
import { allStepsDone, finishFirstRun, firstRunSteps, hasRememberedCut, isFirstCut } from "../../services/first-run";
import { openSampleShoot, startFromFootage } from "../../services/footage";
import { useAgentActivity } from "../../stores/agent-activity-store";
import { useProjectStore } from "../../stores/project-store";
import { useStyleStore } from "../../stores/style-store";
import {
  defaultSpeechPrepDeps,
  getSpeechPrep,
  speechPrepMessage,
  agreeAndStartSpeechModelPrep,
  startSpeechModelPrep,
  subscribeSpeechPrep,
} from "../../services/source-transcripts/speech-model-prep";
import { defaultCompanionDeps } from "../../services/source-transcripts/speech-companion";

type Agent = "claude" | "codex" | "cursor";
const AGENTS: Record<Agent, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };
/** What to ask the agent for in step three. */
const ASK = "Make a first cut of my clips.";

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

function Step({ done, title, id, children, note }: { done: boolean; title: string; id: string; children?: React.ReactNode; note?: React.ReactNode }) {
  const t = useT();
  return (
    <li data-testid={`first-run-${id}`} data-done={done} className={`rounded-lg border p-4 ${done ? "border-green-600/60" : "border-border"}`}>
      <div className="flex items-center gap-2 text-sm font-medium">
        <span aria-hidden className={`grid h-5 w-5 place-items-center rounded-full text-[11px] ${done ? "bg-green-600 text-white" : "border border-border"}`}>{done ? "✓" : ""}</span>
        <span>{title}</span>
        {done && <span className="sr-only">{t("Done")}</span>}
      </div>
      {!done && children}
      {note}
    </li>
  );
}

/** The speech model, getting ready in the background. Never one of the steps: nothing waits for it. */
function SpeechModelLine() {
  const t = useT();
  const prep = useSyncExternalStore(subscribeSpeechPrep, getSpeechPrep, getSpeechPrep);
  useEffect(() => {
    void startSpeechModelPrep(defaultSpeechPrepDeps(defaultCompanionDeps()));
  }, []);
  const ready = prep.phase === "ready";
  return (
    <div className="mt-3 flex items-center gap-2">
      <p data-testid="first-run-speech" data-phase={prep.phase} role="status" className={`text-xs ${ready ? "text-green-500" : "text-fg-2"}`}>
        {speechPrepMessage(prep)}
      </p>
      {prep.phase === "ask" && (
        <button
          type="button"
          className="shrink-0 text-xs text-fg underline underline-offset-4 hover:text-fg-2"
          onClick={() => void agreeAndStartSpeechModelPrep(defaultSpeechPrepDeps(defaultCompanionDeps()))}
        >
          {t("Get it now")}
        </button>
      )}
    </div>
  );
}

/**
 * Three steps, each turning green by itself: an agent connects, footage is open, the agent's first cut
 * lands on the timeline. Nothing is clicked to mark a step done. Once all are done it never comes back.
 */
export function FirstRun() {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const footage = useProjectStore((state) => state.hasOpenProject && state.project.mediaLibrary.items.length > 0);
  const projectId = useProjectStore((state) => (state.hasOpenProject ? state.project.id : ""));
  const lastCall = useAgentActivity((state) => state.last);
  const remembered = useStyleStore((state) => hasRememberedCut(state.baselines, projectId));
  const { route, navigate } = useRouter();
  const [agent, setAgent] = useState<Agent>("claude");
  // Once seen, done: an agent that is closed again, or a cut undone, does not undo the step.
  const [connected, setConnected] = useState(false);
  const [cut, setCut] = useState(false);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [gone, setGone] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => startAgentBridge(), []);
  useEffect(() => startAutoTranscribe(), []);
  useEffect(() => { if (bridge.agents.length) setConnected(true); }, [bridge.agents]);
  useEffect(() => { if (footage && (remembered || isFirstCut(lastCall))) setCut(true); }, [footage, remembered, lastCall]);
  const seen = { agent: connected, footage, cut };
  const step = firstRunSteps(seen);
  const done = allStepsDone(seen);
  const skill = bridge.skills.length > 0;
  useEffect(() => {
    if (!done) return;
    finishFirstRun();
    const timer = window.setTimeout(() => setGone(true), 2_500);
    return () => window.clearTimeout(timer);
  }, [done]);

  const begin = async (work: () => Promise<void>) => {
    if (working) return;
    setWorking(t("Starting…"));
    setError("");
    try {
      await work();
      navigate("editor");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
    } finally {
      setWorking("");
    }
  };
  const drop = (files: File[]) => void begin(() => startFromFootage(files, { onProgress: setWorking }));

  if (gone) return null;
  const commands = agentCommands();
  // Once there is footage the editor matters more: the steps move to a corner.
  const corner = footage && route === "editor" && !working;
  const agentName = bridge.agents[0];

  const steps = (
    <ol className="space-y-3">
      <Step
        id="agent"
        done={step.agent}
        title={step.agent ? (agentName ? t("Your agent is connected ({name})", { name: agentName }) : t("Your agent is connected")) : t("Connect your agent")}
        note={step.agent && !skill && !corner ? (
          <div data-testid="first-run-skill" className="mt-2">
            <p className="text-xs text-fg-2">{t("Also add the editing skill. It shows your agent how to cut a reel.")}</p>
            <Copyable text={skillCommand(agent, bridge.root)} label={t("Copy skill command")} />
          </div>
        ) : undefined}
      >
        <div role="group" aria-label={t("Agent")} className="mt-3 flex gap-3 text-xs">
          {(Object.keys(AGENTS) as Agent[]).map((id) => (
            <button key={id} type="button" aria-pressed={agent === id} className={agent === id ? "text-fg underline underline-offset-4" : "text-fg-2 hover:text-fg"} onClick={() => setAgent(id)}>{AGENTS[id]}</button>
          ))}
        </div>
        <p className="mt-2 text-xs text-fg-2">{agent === "cursor" ? t("Add this to ~/.cursor/mcp.json, then open Cursor’s agent.") : t("Run this in a terminal, then start {agent} in a new window.", { agent: AGENTS[agent] })}</p>
        <Copyable text={commands[agent]} label={t("Copy connect command")} />
        {!skill && (
          <div data-testid="first-run-skill">
            <p className="mt-3 text-xs text-fg-2">{t("Then add the editing skill. It shows your agent how to cut a reel.")}</p>
            <Copyable text={skillCommand(agent, bridge.root)} label={t("Copy skill command")} />
          </div>
        )}
        <p className="mt-2 text-xs text-fg-2">{bridge.status === "paired" ? t("Waiting for an agent…") : bridge.status === "refused" ? t("Cobble is open in another tab. Close that one.") : t("Looking for pnpm cobble…")}</p>
      </Step>
      <Step id="sample" done={step.sample} title={step.sample ? t("Your footage is open") : t("Open the sample")}>
        <div
          data-testid="first-run-drop"
          className="mt-3 grid place-items-center rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            drop([...event.dataTransfer.files]);
          }}
        >
          {working || (
            <div>
              <p>{t("A short talk to camera, with some B-roll.")}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button type="button" onClick={() => void begin(() => openSampleShoot(setWorking))}>{t("Open the sample shoot")}</Button>
                <Button type="button" variant="secondary" onClick={() => picker.current?.click()}>{t("Choose files")}</Button>
              </div>
              <p className="mt-3 text-xs text-fg-2">{t("Or drop your own clips here. The longest one with sound becomes your reel.")}</p>
            </div>
          )}
        </div>
        <input ref={picker} data-testid="first-run-files" type="file" multiple accept="video/*,audio/*,image/*" hidden onChange={(event) => { drop([...(event.target.files ?? [])]); event.target.value = ""; }} />
        {error && <p role="alert" className="mt-2 text-xs text-red-400">{error}</p>}
      </Step>
      <Step id="cut" done={step.cut} title={step.cut ? t("Your first cut is on the timeline") : t("Make a first cut")}>
        <p className="mt-2 text-xs text-fg-2">{step.agent && step.sample ? t("Ask your agent:") : t("When your agent is connected and the footage is open, ask it:")}</p>
        <Copyable text={ASK} label={t("Copy what to ask")} />
        <p className="mt-2 text-xs text-fg-2">{t("This turns green when the cut is on the timeline.")}</p>
      </Step>
    </ol>
  );

  if (corner) {
    return (
      <div data-testid="first-run" data-corner className="fixed bottom-4 left-4 z-[55] w-80 rounded-xl border border-border bg-bg-1 p-3 text-fg shadow-xl">
        <div className="mb-2 flex items-center justify-between text-xs font-medium">
          <span>{done ? t("All set. You made your first cut.") : t("Finish setting up")}</span>
          <button type="button" className="text-fg-2 hover:text-fg" onClick={() => setGone(true)}>{t("Hide")}</button>
        </div>
        {steps}
        <SpeechModelLine />
      </div>
    );
  }
  return (
    <div data-testid="first-run" role="dialog" aria-label={t("Set up Cobble")} className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg">
      <div className="mx-auto w-full max-w-xl px-6 py-10">
        <h1 className="text-2xl font-semibold">{t("Set up Cobble")}</h1>
        <p className="mb-6 mt-1 text-sm text-fg-2">{t("Three steps. Each one turns green by itself.")}</p>
        {steps}
        <SpeechModelLine />
        <button type="button" className="mt-6 text-xs text-fg-2 hover:text-fg" onClick={() => setGone(true)}>{t("Skip for now")}</button>
      </div>
    </div>
  );
}
