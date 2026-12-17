import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Ban, Check, ChevronDown, ChevronRight, CircleAlert, Copy, CornerDownRight, ListChecks, RotateCcw, SendHorizontal, Square, Undo2, X,
} from "lucide-react";
import type { AgentMode } from "@openreel/agent-bridge/protocol";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { installAgentPanel, openVersion, usePanel, type PanelStep, type RunCard } from "../../agent-bridge/agent-panel";
import { useProjectStore } from "../../stores/project-store";
import { useVersions } from "../../stores/versions-store";
import { useT } from "@openreel/i18n/react";
import { translateNow } from "@openreel/i18n/translate";

/**
 * The agent panel, docked under the inspector. The person types a request; the
 * companion starts their own agent (Claude Code or Codex) to do it. Each request
 * is a card with live progress in plain words, what changed, and one undo.
 */

const MODES: Array<{ mode: AgentMode; label: string; hint: string }> = [
  { mode: "ask", label: "Ask", hint: "Answers questions. Changes nothing." },
  { mode: "plan", label: "Plan", hint: "Shows the steps first. Nothing changes until you apply them." },
  { mode: "agent", label: "Agent", hint: "Makes the edits directly." },
];

const OPEN_KEY = "cobble-agent-panel";

function remembered(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "closed";
  } catch {
    return true;
  }
}

function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Ticks once a second while something runs, so time never looks frozen. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

const base = "inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[12px] disabled:opacity-40";
const button = `${base} text-fg-2 hover:bg-bg-2 hover:text-fg disabled:hover:bg-transparent`;
const primary = `${base} bg-accent font-medium text-accent-fg hover:bg-accent-strong`;

function Command({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <span className="mt-1 flex items-center gap-1 rounded-[6px] bg-bg-2 px-2 py-1">
      <code className="min-w-0 flex-1 select-text truncate font-mono text-[12px] text-fg">{text}</code>
      <button
        type="button"
        className={button}
        aria-label={t("Copy")}
        onClick={() => void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1200); }, () => undefined)}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </span>
  );
}

/** What to do when no agent can be started: the real commands, in order. */
function FixSteps() {
  const t = useT();
  const cli = usePanel((state) => state.cli);
  const check = usePanel((state) => state.check);
  if (!cli || cli.state === "ready" || cli.state === "checking") return null;
  const codex = cli.kind === "codex";
  return (
    <div data-testid="agent-panel-fix" className="rounded-[10px] border border-border bg-bg p-3 text-[12px] text-fg">
      <p className="mb-2 flex items-center gap-1 text-[13px] font-medium"><CircleAlert size={14} />
        {cli.state === "missing" ? t("Your agent is not installed yet") : cli.name ? t("{name} is not signed in", { name: cli.name }) : t("Your agent is not signed in")}
      </p>
      <ol className="list-decimal space-y-2 pl-4">
        {cli.state === "missing" && <>
          <li>{t("Install Claude Code: open Terminal and run")}<Command text="curl -fsSL https://claude.ai/install.sh | bash" /></li>
          <li>{t("Run {command} once in Terminal and sign in.", { command: "claude" })}<Command text="claude" /></li>
          <li className="text-fg-2">{t("Or use Codex instead: install it with")}<Command text="npm install -g @openai/codex" />{t("then sign in with")}<Command text="codex login" /></li>
        </>}
        {cli.state === "signed-out" && (codex
          ? <li>{t("Run {command} once in Terminal and sign in.", { command: "codex login" })}<Command text="codex login" /></li>
          : <li>{t("Run {command} once in Terminal and sign in.", { command: "claude" })}<Command text="claude" /></li>)}
        <li>{t("Then check again.")}</li>
      </ol>
      <button type="button" data-testid="agent-panel-check" className={`${button} mt-2 border border-border`} onClick={check}>{t("Check again")}</button>
    </div>
  );
}

function StepLine({ step }: { step: PanelStep }) {
  const icon = step.state === "done" ? <Check size={12} className="text-fg-2" />
    : step.state === "refused" ? <Ban size={12} className="text-fg-2" />
      : step.state === "not-done" ? <X size={12} className="text-fg-2" />
        : <span className="mx-[3px] inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />;
  return (
    <li data-testid="agent-card-step" data-state={step.state} className="flex items-start gap-2 text-[12px] text-fg-2">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0">{step.words}{step.state === "running" ? "…" : ""}{step.reason && <span className="block text-fg-3">{step.reason}</span>}</span>
    </li>
  );
}

function statusOf(card: RunCard, now: number): string {
  const elapsed = clock((card.endedAt ?? now) - card.startedAt);
  if (card.state === "starting") return translateNow("Starting {agent} · {elapsed}", { agent: card.agent, elapsed });
  if (card.state === "running") {
    const latest = [...card.steps].reverse().find((step) => step.state === "running") ?? card.steps.at(-1);
    return `${latest ? `${latest.words}${latest.state === "running" ? "…" : ""}` : translateNow("Thinking…")} · ${elapsed}`;
  }
  if (card.fromTerminal) return translateNow("Proposed from Terminal");
  if (card.state === "stopped") return translateNow("Stopped after {elapsed}", { elapsed });
  if (card.state === "failed") return translateNow("Not finished · {elapsed}", { elapsed });
  const refused = card.steps.filter((step) => step.state === "refused").length;
  const done = translateNow("Done in {elapsed}", { elapsed });
  if (!refused) return done;
  const notMade = card.mode === "ask"
    ? refused === 1 ? translateNow("1 edit was not made in Ask mode") : translateNow("{count} edits were not made in Ask mode", { count: refused })
    : refused === 1 ? translateNow("1 edit was not made in Plan mode") : translateNow("{count} edits were not made in Plan mode", { count: refused });
  return `${done} · ${notMade}`;
}

function Card({ card, onContinue }: { card: RunCard; onContinue: (card: RunCard) => void }) {
  const t = useT();
  const panel = usePanel();
  const versions = useVersions((state) => state.set);
  // Re-read the undo stack when the history changes.
  useProjectStore((state) => state.project);
  const live = card.state === "starting" || card.state === "running";
  const now = useNow(live);
  const [details, setDetails] = useState(false);
  const busy = Boolean(panel.running());
  const applyVersion = card.apply?.versionId ? versions.versions.find((version) => version.id === card.apply?.versionId) : undefined;
  const resultLine = (card.result ?? "").split("\n").find((line) => line.trim()) ?? "";
  return (
    <li data-testid="agent-card" data-state={card.state} data-run-id={card.id} className="rounded-[10px] border border-border bg-bg p-3">
      <p className="whitespace-pre-wrap break-words text-[13px] text-fg">
        {card.apply ? <span className="text-fg-2">{card.apply.versionName ? t("Apply the plan in “{name}”:", { name: card.apply.versionName }) : t("Apply the plan:")} </span> : null}
        {card.fromTerminal ? card.prompt : card.apply ? card.plan?.summary ?? card.prompt : card.prompt}
      </p>
      <p data-testid="agent-card-status" role="status" className="mt-1 flex items-center gap-1 text-[12px] text-fg-2">
        {live && <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}
        {card.state === "done" && !card.fromTerminal && <Check size={12} />}
        {(card.state === "failed" || card.state === "stopped") && <CircleAlert size={12} />}
        <span className="min-w-0 truncate">{statusOf(card, now)}</span>
      </p>
      {live && card.said && <p className="mt-1 line-clamp-2 text-[12px] text-fg-2">{card.said}</p>}

      {card.plan && (
        <div data-testid="agent-card-plan" className="mt-2 rounded-[6px] bg-bg-1 p-2">
          <p className="flex items-center gap-1 text-[12px] font-medium text-fg"><ListChecks size={12} /> {card.plan.summary}</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-[12px] text-fg">
            {card.plan.steps.map((step, index) => <li key={index}>{step}</li>)}
          </ol>
          {!card.appliedBy ? (
            <div className="mt-2 flex flex-wrap gap-1">
              <button type="button" data-testid="agent-card-apply" disabled={busy} className={primary} onClick={() => panel.apply(card.id, false)}>{t("Apply plan")}</button>
              <button type="button" data-testid="agent-card-apply-version" disabled={busy} className={`${button} border border-border`} onClick={() => panel.apply(card.id, true)}>{t("Apply in a new version")}</button>
            </div>
          ) : <p className="mt-2 text-[12px] text-fg-2">{t("Applied below.")}</p>}
        </div>
      )}

      {!live && !card.fromTerminal && (
        <div className="mt-2">
          {resultLine && <p data-testid="agent-card-result" className="line-clamp-2 text-[12px] text-fg">{resultLine}</p>}
          {card.changeWords && <p data-testid="agent-card-change" className="mt-1 text-[12px] text-fg-2">{card.undone ? t("Undone.") : card.plan && !card.appliedBy && !card.edits ? t("Nothing has changed yet. Apply the plan to make these edits.") : card.changeWords}</p>}
          {card.signedOut && <p className="mt-1 text-[12px] text-fg-2">{t("{name} is not signed in. See the steps above.", { name: card.agent })}</p>}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-1">
        {live && <button type="button" data-testid="agent-card-stop" className={`${button} border border-border`} onClick={() => panel.stop(card.id)}><Square size={12} /> {t("Stop")}</button>}
        {panel.canUndo(card.id) && (
          <button type="button" data-testid="agent-card-undo" className={button} onClick={() => panel.undo(card.id)}>
            <Undo2 size={12} /> {card.apply?.versionId ? t("Undo (remove the new version)") : t("Undo")}
          </button>
        )}
        {applyVersion && !card.undone && !live && versions.currentId !== applyVersion.id && (
          <button type="button" className={button} onClick={() => openVersion(applyVersion.id)}>{t("Open the new version")}</button>
        )}
        {!live && !card.fromTerminal && <button type="button" data-testid="agent-card-retry" disabled={busy} className={button} onClick={() => panel.retry(card.id)}><RotateCcw size={12} /> {t("Retry")}</button>}
        {!live && card.sessionId && !card.apply && <button type="button" data-testid="agent-card-continue" disabled={busy} className={button} onClick={() => onContinue(card)}><CornerDownRight size={12} /> {t("Continue")}</button>}
        {(card.steps.length > 0 || (card.result && card.result !== resultLine)) && (
          <button type="button" data-testid="agent-card-details" className={`${button} ml-auto`} aria-expanded={details} onClick={() => setDetails((value) => !value)}>
            {details ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {t("Details")}
          </button>
        )}
      </div>
      {details && (
        <div className="mt-2 border-t border-border pt-2">
          <ul className="space-y-1">{card.steps.map((step) => <StepLine key={step.id} step={step} />)}</ul>
          {card.result && card.result !== resultLine && <p className="mt-2 whitespace-pre-wrap text-[12px] text-fg-2">{card.result}</p>}
        </div>
      )}
    </li>
  );
}

export function AgentPanel() {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const panel = usePanel();
  const [open, setOpen] = useState(remembered);
  const [text, setText] = useState("");
  const [continuing, setContinuing] = useState<RunCard | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const running = panel.running();

  useEffect(() => installAgentPanel(), []);
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView?.({ block: "end" });
  }, [panel.cards.length, running?.steps.length]);

  const toggle = () => setOpen((value) => {
    try { localStorage.setItem(OPEN_KEY, value ? "closed" : "open"); } catch { /* It holds until the page closes. */ }
    return !value;
  });
  const paired = bridge.status === "paired";
  const ready = paired && panel.cli?.state === "ready";
  const submit = () => {
    if (!ready || running) return;
    if (panel.send(text, continuing?.sessionId ? { resume: continuing.sessionId } : undefined)) {
      setText("");
      setContinuing(null);
    }
  };
  const hint = t(MODES.find((item) => item.mode === panel.mode)?.hint ?? "");

  return (
    <section data-testid="agent-panel" aria-label={t("Agent")} className={`flex min-h-0 flex-col border-t border-border bg-bg-1 ${open ? "max-h-[50%] flex-[0_1_auto]" : "shrink-0"}`}>
      <header className="flex h-9 shrink-0 items-center gap-2 px-2">
        <button type="button" className="flex items-center gap-1 text-[13px] font-medium text-fg" aria-expanded={open} onClick={toggle}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {t("Agent")}
        </button>
        {running && !open && <span className="truncate text-[12px] text-fg-2">{running.steps.at(-1)?.words ?? t("Working")}…</span>}
        <div role="radiogroup" aria-label={t("Mode")} className="ml-auto flex rounded-[6px] bg-bg-2 p-0.5">
          {MODES.map((item) => (
            <button
              key={item.mode}
              type="button"
              role="radio"
              aria-checked={panel.mode === item.mode}
              title={t(item.hint)}
              data-testid={`agent-panel-mode-${item.mode}`}
              className={`h-6 rounded-[6px] px-2 text-[12px] ${panel.mode === item.mode ? "bg-bg text-fg shadow-sm" : "text-fg-2 hover:text-fg"}`}
              onClick={() => panel.setMode(item.mode)}
            >
              {t(item.label)}
            </button>
          ))}
        </div>
      </header>
      {open && <>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {!paired ? (
            <p data-testid="agent-panel-empty" className="rounded-[10px] border border-dashed border-border p-3 text-[12px] text-fg-2">
              {bridge.managed ? t("Connecting to Cobble…") : t("To use your agent here, start Cobble with pnpm cobble in Terminal and open the address it prints.")}
            </p>
          ) : <>
            <FixSteps />
            {panel.cli?.state === "checking" && <p className="p-1 text-[12px] text-fg-2">{t("Looking for Claude Code or Codex on this computer…")}</p>}
            {panel.cards.length === 0 && ready && (
              <div data-testid="agent-panel-empty" className="rounded-[10px] border border-dashed border-border p-3 text-[12px] text-fg-2">
                <p className="text-[13px] text-fg">{panel.cli?.name ? t("Tell {name} what to do with this edit.", { name: panel.cli.name }) : t("Tell your agent what to do with this edit.")}</p>
                <p className="mt-1">{t("For example: “Cut the pauses and add captions”, or “What is the strongest opening line?”")}</p>
                <p className="mt-2">{t("Ask answers questions and changes nothing. Plan shows the steps first. Agent makes the edits. Every request is one undo.")}</p>
              </div>
            )}
            <ol ref={list} className="space-y-2">
              {panel.cards.map((card) => <Card key={card.id} card={card} onContinue={(item) => { setContinuing(item); input.current?.focus(); }} />)}
            </ol>
          </>}
        </div>
        <div className="shrink-0 border-t border-border p-2">
          {continuing && (
            <p className="mb-1 flex items-center gap-1 text-[12px] text-fg-2">
              <CornerDownRight size={12} /> <span className="min-w-0 flex-1 truncate">{t("Continuing “{prompt}”", { prompt: continuing.prompt })}</span>
              <button type="button" className={button} aria-label={t("Start fresh instead")} onClick={() => setContinuing(null)}><X size={12} /></button>
            </p>
          )}
          <div className="flex items-end gap-1 rounded-[6px] border border-border bg-bg px-2 py-1 focus-within:border-accent">
            <textarea
              ref={input}
              data-testid="agent-panel-input"
              rows={2}
              value={text}
              disabled={!ready}
              placeholder={ready ? `${hint} ${t("Enter to send.")}` : t("Your agent is not ready yet.")}
              aria-label={t("What should the agent do?")}
              className="min-h-[36px] flex-1 resize-none bg-transparent text-[13px] text-fg outline-none placeholder:text-fg-3 select-text"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
            {running ? (
              <button type="button" data-testid="agent-panel-stop" className={`${button} border border-border`} onClick={() => panel.stop(running.id)}><Square size={12} /> {t("Stop")}</button>
            ) : (
              <button type="button" data-testid="agent-panel-send" aria-label={t("Send")} disabled={!ready || !text.trim()} className={primary} onClick={submit}><SendHorizontal size={12} /></button>
            )}
          </div>
          {ready && <p className="mt-1 text-[12px] text-fg-3">{t("Runs with your {name}", { name: panel.cli?.name ?? "" })}{panel.mode === "ask" ? ` · ${t("Ask mode: nothing is changed")}` : panel.mode === "plan" ? ` · ${t("Plan mode: nothing changes until you apply")}` : ""}</p>}
        </div>
      </>}
    </section>
  );
}
