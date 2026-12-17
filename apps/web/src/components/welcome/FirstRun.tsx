import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@openreel/ui";
import { agentCommands, getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../agent-bridge/client";
import { useRouter } from "../../hooks/use-router";
import { startAutoTranscribe } from "../../services/auto-transcribe";
import { finishFirstRun } from "../../services/first-run";
import { openSampleShoot, startFromFootage } from "../../services/footage";
import { useProjectStore } from "../../stores/project-store";
import {
  defaultSpeechPrepDeps,
  getSpeechPrep,
  speechPrepMessage,
  startSpeechModelPrep,
  subscribeSpeechPrep,
} from "../../services/source-transcripts/speech-model-prep";
import { defaultCompanionDeps } from "../../services/source-transcripts/speech-companion";

type Agent = "claude" | "codex" | "cursor";
const AGENTS: Record<Agent, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };

function skillCommand(agent: Agent, root: string): string {
  const home = { claude: "~/.claude/skills", codex: "~/.agents/skills", cursor: "~/.cursor/skills" }[agent];
  const from = /[^\w./-]/.test(root) ? `"${root}/skill"` : `${root || "<your cobble folder>"}/skill`;
  return `mkdir -p ${home} && ln -sfn ${from} ${home}/cobble-first-cut`;
}

function Copyable({ text, label }: { text: string; label: string }) {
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
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Step({ done, title, id, children }: { done: boolean; title: string; id: string; children?: React.ReactNode }) {
  return (
    <li data-testid={`first-run-${id}`} data-done={done} className={`rounded-lg border p-4 ${done ? "border-green-600/60" : "border-border"}`}>
      <div className="flex items-center gap-2 text-sm font-medium">
        <span aria-hidden className={`grid h-5 w-5 place-items-center rounded-full text-[11px] ${done ? "bg-green-600 text-white" : "border border-border"}`}>{done ? "✓" : ""}</span>
        <span>{title}</span>
        {done && <span className="sr-only">Done</span>}
      </div>
      {!done && children}
    </li>
  );
}

/** The speech model, getting ready in the background. Never one of the steps: nothing waits for it. */
function SpeechModelLine() {
  const prep = useSyncExternalStore(subscribeSpeechPrep, getSpeechPrep, getSpeechPrep);
  useEffect(() => {
    void startSpeechModelPrep(defaultSpeechPrepDeps(defaultCompanionDeps()));
  }, []);
  const ready = prep.phase === "ready";
  return (
    <p data-testid="first-run-speech" data-phase={prep.phase} role="status" className={`mt-3 text-xs ${ready ? "text-green-500" : "text-fg-2"}`}>
      {speechPrepMessage(prep)}
    </p>
  );
}

/** Three steps, each turning green by itself. Once all are done it never comes back. */
export function FirstRun() {
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const footage = useProjectStore((state) => state.hasOpenProject && state.project.mediaLibrary.items.length > 0);
  const { route, navigate } = useRouter();
  const [agent, setAgent] = useState<Agent>("claude");
  // Once seen, done: an agent that is closed again does not undo the step.
  const [connected, setConnected] = useState(false);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [gone, setGone] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => startAgentBridge(), []);
  useEffect(() => startAutoTranscribe(), []);
  useEffect(() => { if (bridge.agents.length) setConnected(true); }, [bridge.agents]);
  const skill = bridge.skills.length > 0;
  const done = connected && skill && footage;
  useEffect(() => {
    if (!done) return;
    finishFirstRun();
    const timer = window.setTimeout(() => setGone(true), 2_500);
    return () => window.clearTimeout(timer);
  }, [done]);

  const begin = async (work: () => Promise<void>) => {
    if (working) return;
    setWorking("Starting…");
    setError("");
    try {
      await work();
      navigate("editor");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "That did not work. Try again.");
    } finally {
      setWorking("");
    }
  };
  const drop = (files: File[]) => void begin(() => startFromFootage(files, { onProgress: setWorking }));

  if (gone) return null;
  const commands = agentCommands();
  // Once there is footage the editor matters more: the steps that are left move to a corner.
  const corner = footage && route === "editor" && !working;

  const steps = (
    <ol className="space-y-3">
      <Step id="agent" done={connected} title={connected ? `Your agent is connected${bridge.agents[0] ? ` (${bridge.agents[0]})` : ""}` : "Connect your agent"}>
        <div role="group" aria-label="Agent" className="mt-3 flex gap-3 text-xs">
          {(Object.keys(AGENTS) as Agent[]).map((id) => (
            <button key={id} type="button" aria-pressed={agent === id} className={agent === id ? "text-fg underline underline-offset-4" : "text-fg-2 hover:text-fg"} onClick={() => setAgent(id)}>{AGENTS[id]}</button>
          ))}
        </div>
        <p className="mt-2 text-xs text-fg-2">{agent === "cursor" ? "Add this to ~/.cursor/mcp.json, then open Cursor’s agent." : `Run this in a terminal, then start ${AGENTS[agent]} in a new window.`}</p>
        <Copyable text={commands[agent]} label="Copy connect command" />
        <p className="mt-2 text-xs text-fg-2">{bridge.status === "paired" ? "Waiting for an agent…" : bridge.status === "refused" ? "Cobble is open in another tab. Close that one." : "Looking for pnpm cobble…"}</p>
      </Step>
      <Step id="skill" done={skill} title={skill ? "The editing skill is installed" : "Install the editing skill"}>
        <p className="mt-2 text-xs text-fg-2">It teaches your agent how to cut a reel. Run this in a terminal.</p>
        <Copyable text={skillCommand(agent, bridge.root)} label="Copy skill command" />
      </Step>
      <Step id="footage" done={footage} title={footage ? "Your footage is in" : "Add your footage"}>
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
              <p>Drop your clips here</p>
              <p className="mt-1 text-xs text-fg-2">The longest one with sound becomes your reel. The rest is B-roll.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button type="button" onClick={() => picker.current?.click()}>Choose files</Button>
                <Button type="button" variant="secondary" onClick={() => void begin(() => openSampleShoot(setWorking))}>Open the sample shoot</Button>
              </div>
            </div>
          )}
        </div>
        <input ref={picker} data-testid="first-run-files" type="file" multiple accept="video/*,audio/*,image/*" hidden onChange={(event) => { drop([...(event.target.files ?? [])]); event.target.value = ""; }} />
        {error && <p role="alert" className="mt-2 text-xs text-red-400">{error}</p>}
      </Step>
    </ol>
  );

  if (corner) {
    return (
      <div data-testid="first-run" data-corner className="fixed bottom-4 left-4 z-[55] w-80 rounded-xl border border-border bg-bg-1 p-3 text-fg shadow-xl">
        <div className="mb-2 flex items-center justify-between text-xs font-medium">
          <span>{done ? "All set. Ask your agent for a first cut." : "Finish setting up"}</span>
          <button type="button" className="text-fg-2 hover:text-fg" onClick={() => setGone(true)}>Hide</button>
        </div>
        {!done && steps}
        <SpeechModelLine />
      </div>
    );
  }
  return (
    <div data-testid="first-run" role="dialog" aria-label="Set up Cobble" className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg">
      <div className="mx-auto w-full max-w-xl px-6 py-10">
        <h1 className="text-2xl font-semibold">Set up Cobble</h1>
        <p className="mb-6 mt-1 text-sm text-fg-2">Three steps. Each one turns green when it is done.</p>
        {steps}
        <SpeechModelLine />
        <button type="button" className="mt-6 text-xs text-fg-2 hover:text-fg" onClick={() => setGone(true)}>Skip for now</button>
      </div>
    </div>
  );
}
