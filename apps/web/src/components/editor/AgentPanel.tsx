import { focusInside } from "../../utils/focus-inside";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ArrowUp, Ban, Captions, Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Copy, CornerDownRight, History, LayoutGrid, ListChecks,
  Paperclip, Pencil, Plus, RotateCcw, Scissors, Smartphone, Square, Star, X,
} from "lucide-react";
import type { AgentMode, AgentModelId } from "@openreel/agent-bridge/protocol";
import { AGENT_MODELS } from "@openreel/agent-bridge";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { bridgeBehind, chatContext, installAgentPanel, openVersion, shortElapsed, summaryOf, usePanel, type PanelStep, type RunCard } from "../../agent-bridge/agent-panel";
import { AgentBridgeChip } from "../../agent-bridge/AgentBridgeChip";
import { requestMediaImport } from "../../services/import-request";
import { useVersions } from "../../stores/versions-store";
import { fullTime, relativeTime } from "../../video-plan/relative-time";
import { useT } from "@openreel/i18n/react";
import { noteSaid } from "../../services/style-notes";
import { noteTheirWords } from "../../services/buddy/their-words";
import { heard } from "../../services/cobble-state";
import { Cobble } from "../brand/Cobble";
import { chatVersion, useAtWork } from "./chat-version";
import { usePlanCheckPanelOpen } from "../../video-plan/plan-check-actions";
import { MadePreviewCards } from "./MadePreviewCard";
import { SavedLines } from "../buddy/SavedLines";
import { translateNow } from "@openreel/i18n/translate";

/**
 * The chat column at the left of the editor. The person types a request; the
 * companion starts their own agent (Claude Code or Codex) to do it. The
 * conversation is the person's requests and the agent's replies: steps in grey,
 * what it said, what changed, and one undo for each request.
 */

const MODES: Array<{ mode: AgentMode; label: string; note: string; hint: string }> = [
  { mode: "agent", label: "Agent", note: "edits", hint: "Makes the edits directly." },
  { mode: "plan", label: "Plan", note: "asks first", hint: "Shows the steps first. Nothing changes until you apply them." },
  { mode: "ask", label: "Ask", note: "changes nothing", hint: "Answers questions. Changes nothing." },
];

export const MODEL_NOTES: Partial<Record<AgentModelId, string>> = {
  "claude-opus-5-5": "best",
  "claude-sonnet-5-5": "fast",
  "claude-haiku-5-5": "fastest",
};

/** What to start with, sent as it reads. */
export const SUGGESTIONS = [
  { text: "Keep the best clips", Icon: Star },
  { text: "Cut the pauses", Icon: Scissors },
  { text: "Add captions", Icon: Captions },
  { text: "Make a vertical short", Icon: Smartphone },
  { text: "Show me three hooks", Icon: LayoutGrid },
] as const;

/** Ticks while something runs (four times a second, so the timer never looks frozen); once a minute otherwise. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), active ? 250 : 60_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/** A small menu that opens upward from its button and stays inside the column. */
function Picker<T extends string>({ testId, label, value, items, onPick, disabled, title }: {
  testId: string;
  label: string;
  value: T;
  items: Array<{ value: T; label: string; note?: string; testId?: string }>;
  onPick: (value: T) => void;
  disabled?: boolean;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", escape, true);
    return () => { window.removeEventListener("pointerdown", close, true); window.removeEventListener("keydown", escape, true); };
  }, [open]);
  const current = items.find((item) => item.value === value);
  return (
    <div ref={box} className="cb-pick">
      <button type="button" className="cb-pick-btn" data-testid={testId} data-value={value} aria-haspopup="menu" aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? value}`} title={title ?? label} disabled={disabled} onClick={() => setOpen((was) => !was)}>
        {current?.label ?? value}<ChevronDown aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label={label} className="cb-menu">
          {items.map((item) => (
            <button key={item.value} type="button" role="menuitemradio" aria-checked={item.value === value} data-testid={item.testId}
              className="cb-menu-item" onClick={() => { onPick(item.value); setOpen(false); }}>
              <span>{item.label}</span>{item.note && <small>{item.note}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Command({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <span className="mt-1 flex items-center gap-1 rounded-[6px] border border-border px-2 py-1">
      <code className="min-w-0 flex-1 select-text truncate font-mono text-[13px] text-fg">{text}</code>
      <button
        type="button"
        className="cb-chip"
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
    <div data-testid="agent-panel-fix" className="cb-fix">
      <p className="mb-2 flex items-center gap-1 font-medium text-fg"><CircleAlert size={14} />
        {cli.state === "missing" ? t("Claude Code isn't installed yet") : cli.name ? t("{name} is not signed in", { name: cli.name }) : t("Claude Code isn't signed in")}
      </p>
      <ol className="list-decimal space-y-2 pl-4">
        {cli.state === "missing" && <>
          <li>{t("Paste this in Terminal")}<Command text="curl -fsSL https://claude.ai/install.sh | bash" /></li>
          <li>{t("Then this, and sign in")}<Command text="claude" /></li>
          <li className="text-fg-2 list-none"><details><summary>{t("Or use Codex")}</summary><Command text="npm install -g @openai/codex" /><Command text="codex login" /></details></li>
        </>}
        {cli.state === "signed-out" && (codex
          ? <li>{t("Paste this in Terminal, and sign in")}<Command text="codex login" /></li>
          : <li>{t("Paste this in Terminal, and sign in")}<Command text="claude" /></li>)}
      </ol>
      <button type="button" data-testid="agent-panel-check" className="cb-chip mt-2" onClick={check}>{t("Check again")}</button>
    </div>
  );
}

function StepLine({ step }: { step: PanelStep }) {
  const icon = step.state === "done" ? <Check size={12} />
    : step.state === "refused" ? <Ban size={12} />
      : step.state === "not-done" ? <X size={12} />
        : <span className="cb-step-dot" />;
  return (
    <li data-testid="agent-card-step" data-state={step.state} className="cb-step">
      <span className="cb-step-icon">{icon}</span>
      <span className="min-w-0">{step.words}{step.state === "running" ? "…" : ""}{step.reason && <span className="block">{step.reason}</span>}</span>
    </li>
  );
}

/** The mark beside a finished working line. While it works, Cobble itself shows it. */
function WorkMark({ live, failed }: { live: boolean; failed?: boolean }) {
  if (failed) return <CircleAlert size={13} aria-hidden className="cb-work-icon" data-failed />;
  return live ? null : <Check size={13} aria-hidden className="cb-work-icon" />;
}

/** Cobble in the chat, on the edge of the box; away while it is at the timeline (chat-version.ts). */
function Perch({ children, inThread }: { children?: ReactNode; inThread: boolean }) {
  const away = useAtWork((state) => state.away);
  return (
    <div className="cb-chat-perch" data-testid="chat-perch">
      {children}
      {!inThread && <span className="cb-chat-cobble" data-away={away || undefined}>{!away && <Cobble size={56} place="chat" />}</span>}
    </div>
  );
}

/** What the collapsed line says: live, the current step ("Finding angles 29s"); done, what it did and how long. */
function workLabel(card: RunCard, now: number): { label: string; time: string } {
  const time = shortElapsed((card.endedAt ?? now) - card.startedAt);
  if (card.state === "starting" || card.state === "running") {
    // The step in hand, or the latest one; "Thinking" before the first.
    const step = [...card.steps].reverse().find((item) => item.state === "running") ?? card.steps.at(-1);
    return { label: step ? step.words : translateNow("Thinking"), time };
  }
  if (card.state === "stopped") return { label: translateNow("Stopped"), time };
  const summary = summaryOf(card.steps);
  if (card.state === "failed") return { label: summary || translateNow("Not finished"), time };
  return { label: summary || translateNow("Thought"), time };
}

/** One quiet line where the reply goes: the mark, the label and a running timer; the chevron opens the steps. */
function WorkLine({ card, now, open, onToggle }: { card: RunCard; now: number; open: boolean; onToggle: () => void }) {
  const t = useT();
  const live = card.state === "starting" || card.state === "running";
  const { label, time } = workLabel(card, now);
  const details = card.steps.length > 0 || (card.notes?.length ?? 0) > 0;
  return (
    <button type="button" className="cb-work" data-testid="agent-work" data-state={live ? "live" : card.state} aria-expanded={open}
      disabled={!details && !live} onClick={onToggle} title={open ? t("Hide the steps") : t("Show the steps")}>
      <WorkMark live={live} failed={card.state === "failed"} />
      <span className="cb-work-label" data-testid="agent-work-label">{label}</span>
      <span className={!live && /^\ds$/.test(time) ? "sr-only" : "cb-work-time"} data-testid="agent-work-time">{live ? time : `· ${time}`}</span>
      {(details || live) && <ChevronDown aria-hidden className="cb-work-chev" />}
    </button>
  );
}

/** Inside the collapsed part: the steps and the agent's own notes between them. */
function WorkDetails({ card }: { card: RunCard }) {
  return (
    <div className="cb-work-open" data-testid="agent-work-details">
      {card.steps.length > 0 && <ul className="cb-steps">{card.steps.map((step) => <StepLine key={step.id} step={step} />)}</ul>}
      {(card.notes ?? []).map((note, index) => <p key={index} className="cb-work-note" data-testid="agent-work-note">{note}</p>)}
    </div>
  );
}

function CopyButton({ text, label, testId }: { text: string; label: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="cb-msg-act" data-testid={testId} aria-label={label} title={label}
      onClick={() => void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1200); }, () => undefined)}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
    </button>
  );
}

/** The one line for a stale bridge, with Restart. Shown before a run, and when a tool was refused in one. */
export function RestartLine() {
  const t = useT();
  const restart = usePanel((state) => state.restart);
  const busy = usePanel((state) => Boolean(state.running()));
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const coming = restart === "asked" || bridge.status !== "paired";
  return (
    <div className="cb-restart" data-testid="bridge-restart-line" role="status">
      <p>{t("Cobble updated. Restart the bridge to carry on.")}</p>
      {restart === "manual" ? (
        <p className="cb-s2-muted" data-testid="bridge-restart-manual">
          {bridge.managed ? t("Stop Cobble with Ctrl+C in its Terminal, then run pnpm cobble again.") : t("Stop the bridge with Ctrl+C in its Terminal, download it again and run its command.")}
        </p>
      ) : (
        <button type="button" className="cb-chip" data-testid="bridge-restart" disabled={coming || busy} onClick={() => usePanel.getState().restartBridge()}>
          <RotateCcw size={12} aria-hidden /> {coming ? t("Restarting…") : t("Restart")}
        </button>
      )}
    </div>
  );
}

/** "This also undoes 2 changes you made yourself." Once, before going back, with the choice to keep them. */
function HandEditsAsk({ count, onPick }: { count: number; onPick: (keep: boolean | null) => void }) {
  const t = useT();
  return (
    <div className="cb-handedits" role="alertdialog" data-testid="hand-edits-ask">
      <p>{count === 1 ? t("This also undoes 1 change you made yourself.") : t("This also undoes {count} changes you made yourself.", { count })}</p>
      <div className="cb-row-actions">
        <button type="button" className="cb-chip" data-testid="hand-edits-undo" onClick={() => onPick(false)}>{t("Undo them too")}</button>
        <button type="button" className="cb-chip" data-testid="hand-edits-keep" onClick={() => onPick(true)}>{t("Keep my changes")}</button>
        <button type="button" className="cb-chip" data-quiet data-testid="hand-edits-cancel" onClick={() => onPick(null)}>{t("Cancel")}</button>
      </div>
    </div>
  );
}

/** The person's message: its words, and under it on hover or focus when it was sent, Copy, Edit and Retry. */
function UserMessage({ card, attachmentView }: { card: RunCard; attachmentView?: AgentPanelProps["attachmentView"] }) {
  const t = useT();
  const busy = usePanel((state) => Boolean(state.running()));
  const [editing, setEditing] = useState(false);
  const [words, setWords] = useState(card.prompt);
  const [asking, setAsking] = useState<null | { count: number; go: (keep: boolean) => void }>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useNow(false);
  useEffect(() => { if (editing) { setWords(card.prompt); box.current?.focus(); } }, [editing, card.prompt]);
  const versions = card.branches?.length ?? 0;
  const at = card.branch ?? 0;
  const own = !card.fromTerminal && !card.apply;
  // Going back undoes the person's own edits made since: ask once, with the choice to keep them.
  const goBack = (go: (keep: boolean) => void) => {
    const count = usePanel.getState().handEdits(card.id);
    if (count > 0) setAsking({ count, go });
    else go(false);
  };
  const send = () => {
    const text = words.trim();
    if (!text) return;
    goBack((keep) => { noteTheirWords(text); if (usePanel.getState().edit(card.id, text, { keep })) setEditing(false); });
  };
  if (editing) {
    return (
      <div className="cb-msg-user cb-msg-editing" data-testid="message-editing">
        <textarea ref={box} data-testid="message-edit-input" value={words} rows={3} aria-label={t("Edit your message")} className="select-text"
          onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(); }
            if (event.key === "Escape") setEditing(false);
          }} />
        {asking && <HandEditsAsk count={asking.count} onPick={(keep) => { const go = asking.go; setAsking(null); if (keep !== null) go(keep); }} />}
        <div className="cb-row-actions">
          <button type="button" className="cb-chip" data-quiet data-testid="message-edit-cancel" onClick={() => setEditing(false)}>{t("Cancel")}</button>
          <button type="button" className="cb-chip" data-testid="message-edit-send" disabled={busy || !words.trim()} onClick={send}>{t("Send")}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="cb-turn-user" data-testid="user-message">
      <p className="cb-msg-user" tabIndex={0}>
        {card.apply ? <span className="text-fg-2">{card.apply.versionName ? t("Apply the plan in “{name}”:", { name: card.apply.versionName }) : t("Apply the plan:")} </span> : null}
        {card.fromTerminal ? card.prompt : card.apply ? card.plan?.summary ?? card.prompt : card.prompt}
      </p>
      {card.attachments?.length && attachmentView ? attachmentView(card.attachments) : null}
      {asking && <HandEditsAsk count={asking.count} onPick={(keep) => { const go = asking.go; setAsking(null); if (keep !== null) go(keep); }} />}
      <div className="cb-user-row">
        {versions > 1 && (
          <span className="cb-versions" data-testid="message-versions" data-at={at + 1} data-of={versions}>
            <button type="button" className="cb-msg-act" data-testid="message-version-prev" aria-label={t("Earlier version")} disabled={busy || at === 0}
              onClick={() => usePanel.getState().showVersion(card.id, at - 1)}><ChevronLeft aria-hidden /></button>
            <span>{at + 1} / {versions}</span>
            <button type="button" className="cb-msg-act" data-testid="message-version-next" aria-label={t("Later version")} disabled={busy || at === versions - 1}
              onClick={() => usePanel.getState().showVersion(card.id, at + 1)}><ChevronRight aria-hidden /></button>
          </span>
        )}
        <span className="cb-user-acts" data-testid="message-actions">
          <time className="cb-msg-time" data-testid="message-time" dateTime={new Date(card.startedAt).toISOString()} title={fullTime(card.startedAt)}>{relativeTime(card.startedAt)}</time>
          <CopyButton text={card.prompt} label={t("Copy")} testId="message-copy" />
          {own && <button type="button" className="cb-msg-act" data-testid="message-edit" aria-label={t("Edit")} title={t("Edit")} disabled={busy} onClick={() => setEditing(true)}><Pencil aria-hidden /></button>}
          {own && <button type="button" className="cb-msg-act" data-testid="message-retry" aria-label={t("Retry")} title={t("Retry")} disabled={busy}
            onClick={() => goBack((keep) => usePanel.getState().retry(card.id, { keep }))}><RotateCcw aria-hidden /></button>}
        </span>
      </div>
    </div>
  );
}

/** They asked for a change (in English; elsewhere the reply speaks for itself). */
const ASKS_CHANGE = /^(?!.*\?\s*$).*\b(add|put|make|cut|remove|delete|trim|change|move|slow|speed|captions?|title|text|shorten|split|turn|set|fix|replace|undo)\b/is;

/** A step that failed in a way the person must know about stays outside the collapsed part. */
const mattersOutside = (step: PanelStep) => step.state === "not-done" && Boolean(step.reason);

function Reply({ card, place, extras, cobble }: { card: RunCard; /** Cobble beside this one: the latest, in version 3. */ cobble?: boolean; place: AgentPanelProps["place"]; extras?: AgentPanelProps["turnExtras"] }) {
  const t = useT();
  const panel = usePanel();
  const versions = useVersions((state) => state.set);
  const live = card.state === "starting" || card.state === "running";
  const now = useNow(live);
  const [open, setOpen] = useState(false);
  const busy = Boolean(panel.running());
  const applyVersion = card.apply?.versionId ? versions.versions.find((version) => version.id === card.apply?.versionId) : undefined;
  const result = card.result ?? "";
  const failedSteps = live ? [] : card.steps.filter(mattersOutside);
  // "What changed" only when the timeline changed, and never on Plan (the script beside the chat shows its own).
  const timelineEdits = (card.edits ?? 0) > (card.scriptEdits ?? 0);
  const showChange = place !== "plan" && !live && !card.fromTerminal && timelineEdits && Boolean(card.changeWords) && card.changeWords !== "Nothing on the timeline changed.";
  // They asked for a change and none was made: said plainly, whatever the reply says. 
  const nothingChanged = place !== "plan" && card.state === "done" && card.mode === "agent" && !card.fromTerminal && card.untouched && !card.edits && !card.undone && !card.plan && ASKS_CHANGE.test(card.prompt);
  const cutShort = card.state === "stopped" || (card.state === "failed" && !card.signedOut && !card.denied);
  return (
    <div className="cb-msg-agent" data-cobble={cobble || undefined}>
      {cobble && <Cobble size={48} place="chat" className="cb-msg-cobble" />}
      <WorkLine card={card} now={now} open={open} onToggle={() => setOpen((was) => !was)} />
      {open && <WorkDetails card={card} />}
      {live && card.streamed && <p className="cb-result cb-streaming" data-testid="agent-card-streaming">{card.streamed}</p>}
      {card.denied && <RestartLine />}

      {card.plan && (
        <div data-testid="agent-card-plan" className="cb-plan">
          <p className="flex items-center gap-1 font-medium text-fg"><ListChecks size={13} aria-hidden /> {card.plan.summary}</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            {card.plan.steps.map((step, index) => <li key={index}>{step}</li>)}
          </ol>
          {!card.appliedBy ? (
            <div className="cb-row-actions">
              <button type="button" data-testid="agent-card-apply" disabled={busy} className="cb-chip" data-solid onClick={() => panel.apply(card.id, false)}>{t("Apply plan")}</button>
              <button type="button" data-testid="agent-card-apply-version" disabled={busy} className="cb-chip" onClick={() => panel.apply(card.id, true)}>{t("Apply in a new version")}</button>
            </div>
          ) : <p className="mt-2 text-fg-2">{t("Applied below.")}</p>}
        </div>
      )}

      {/* What really happened comes before what it says about it. */}
      {failedSteps.map((step) => <p key={step.id} className="cb-said" data-testid="agent-card-failed-step"><X size={12} aria-hidden /> {step.words}: {step.reason}</p>)}
      {!live && !card.fromTerminal && result && <p data-testid="agent-card-result" className="cb-result">{result}</p>}
      {!live && result && !card.fromTerminal && (
        <div className="cb-reply-acts"><CopyButton text={result} label={t("Copy")} testId="agent-card-copy" /></div>
      )}
      {!live && card.signedOut && <p className="cb-said">{t("{name} is not signed in. See the steps above.", { name: card.agent })}</p>}

      {nothingChanged && <p className="cb-said" data-testid="agent-card-nothing">{t("Nothing on the timeline changed.")}</p>}
      {showChange && (
        // Its own words come first; what changed on the timeline is with the steps, one tap away.
        <div className={open || !result || card.undone || card.plan ? "cb-differs" : "sr-only"}>
          <h4 className="sr-only">{t("What changed")}</h4>
          <p data-testid="agent-card-change">{card.undone ? t("Undone.") : card.plan && !card.appliedBy && !card.edits ? t("Nothing has changed yet. Apply the plan to make these edits.") : card.changeWords}</p>
        </div>
      )}
      {applyVersion && !card.undone && !live && versions.currentId !== applyVersion.id && (
        <div className="cb-row-actions"><button type="button" className="cb-chip" onClick={() => openVersion(applyVersion.id)}>{t("Open the new version")}</button></div>
      )}

      <SavedLines runId={card.id} />
      <MadePreviewCards runId={card.id} />
      {extras?.(card)}

      {cutShort && (
        <p className="cb-cutshort" data-testid="agent-card-cut-short">
          <span className={result && card.state !== "stopped" ? "sr-only" : undefined}>{card.state === "stopped" ? t("Stopped before it finished.") : t("This stopped before it finished.")}</span>
          {card.sessionId && !card.apply && <button type="button" className="cb-chip" data-testid="agent-card-continue" disabled={busy} onClick={() => panel.continueRun(card.id)}><CornerDownRight size={12} aria-hidden /> {t("Continue")}</button>}
        </p>
      )}
    </div>
  );
}

/** One turn: the person's message, then the reply. */
function Turn({ card, attachmentView, place, extras, cobble }: { card: RunCard; cobble?: boolean; attachmentView?: AgentPanelProps["attachmentView"]; place: AgentPanelProps["place"]; extras?: AgentPanelProps["turnExtras"] }) {
  return (
    <li data-testid="agent-card" data-state={card.state} data-run-id={card.id} data-session={card.sessionId} className="cb-turn">
      <UserMessage card={card} attachmentView={attachmentView} />
      <Reply card={card} place={place} extras={extras} cobble={cobble} />
    </li>
  );
}

/** A message held for a stale bridge: the person's words, and the Restart line where the reply will go. */
function WaitingTurn({ prompt }: { prompt: string }) {
  const t = useT();
  const restarting = usePanel((state) => (state.restart ?? "idle") !== "idle") || bridgeBehind();
  return (
    <li data-testid="agent-card-waiting" className="cb-turn">
      <div className="cb-turn-user"><p className="cb-msg-user">{prompt}</p></div>
      <div className="cb-msg-agent">{restarting ? <RestartLine /> : <p className="cb-said" role="status">{t("One moment…")}</p>}</div>
    </li>
  );
}

function HistoryButton() {
  const t = useT();
  const history = usePanel((state) => state.history);
  const openChat = usePanel((state) => state.openChat);
  const running = usePanel((state) => Boolean(state.running()));
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, [open]);
  return (
    <div ref={box} className="cb-pick">
      <button type="button" className="cb-icon" data-testid="chat-history" aria-label={t("History")} title={t("History")} aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        <History aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label={t("Earlier chats")} className="cb-menu" data-below>
          {history.length === 0 && <p className="cb-menu-empty">{t("No earlier chats yet.")}</p>}
          {history.map((chat) => (
            <button key={chat.id} type="button" role="menuitem" data-testid="chat-history-item" className="cb-menu-item" disabled={running}
              onClick={() => { openChat(chat.id); setOpen(false); }}>
              <span className="truncate">{chat.title || t("Chat")}</span>
              <small>{new Date(chat.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const tokens = (count: number) => (count >= 1_000_000 ? `${+(count / 1_000_000).toFixed(count % 1_000_000 ? 1 : 0)}M` : `${Math.round(count / 1000)}k`);

/**
 * How full the agent's context is, from the agent's own usage reports against the window of the model in use.
 * "Unknown" when the agent does not report it (Codex). Warns at 80%; at 90% offers a new chat that starts from a summary.
 */
function ContextRing() {
  const t = useT();
  const panel = usePanel();
  const codex = panel.cli?.kind === "codex";
  const usage = codex ? null : chatContext(panel.cards, panel.windows);
  const known = usage && usage.window ? usage : null;
  const share = known ? Math.min(1, known.used / known.window!) : 0;
  const level = !known ? "unknown" : share >= 0.9 ? "full" : share >= 0.8 ? "warn" : "ok";
  const label = known
    ? t("{used} / {window} tokens", { used: tokens(known.used), window: tokens(known.window!) })
    : usage ? t("{used} tokens used; context size unknown", { used: tokens(usage.used) }) : panel.cards.length || codex ? t("Context use unknown") : t("No context used yet");
  const r = 6;
  const around = 2 * Math.PI * r;
  return (
    <span className="cb-ring-box">
      <span className="cb-ring" data-testid="context-ring" data-level={level} data-used={usage?.used ?? ""} data-window={known?.window ?? ""} title={label} aria-label={label} role="img">
        <svg viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r={r} className="cb-ring-track" strokeDasharray={level === "unknown" && (usage || codex) ? "2 2" : undefined} />
          {known && <circle cx="8" cy="8" r={r} className="cb-ring-fill" strokeDasharray={`${share * around} ${around}`} transform="rotate(-90 8 8)" />}
        </svg>
      </span>
      {level === "full" && !panel.running() && (
        <button type="button" className="cb-ring-new" data-testid="context-new-chat" onClick={() => panel.newChatWithSummary()}>{t("Start a new chat with a summary")}</button>
      )}
    </span>
  );
}

const plainName = (file: File) => file.name.replace(/[\r\n]+/g, " ").slice(0, 120);

export interface AgentPanelProps {
  /** Shown in place of the usual suggestions when the chat is empty (the Script screen asks what the video is about). */
  emptyState?: ReactNode;
  /** Put after the conversation, inside its scroll: questions with buttons, for example. */
  after?: ReactNode;
  /** Replaces the input's placeholder. */
  placeholder?: string;
  /** Pinned just above the input box: the Script screen's tiny question. */
  aboveComposer?: ReactNode;
  /** One more button in the composer's bar, before send: the Script screen's mic. */
  composerExtra?: ReactNode;
  /** The Script screen has its own header; the panel's goes. */
  hideHeader?: boolean;
  /** Words to put in the input box (the mic's transcript): each new value replaces what is there. */
  draft?: { text: string; n: number };
  /** Replaces the input box and the connection line under it (the Plan screen's own box). */
  composer?: ReactNode;
  /** Shows the files attached to a message (the Plan screen's attachment cards). */
  attachmentView?: (attachments: NonNullable<RunCard["attachments"]>) => ReactNode;
  /** Which screen the chat is on: Plan shows no "What changed" (the script beside it shows its own changes). */
  place?: "plan" | "editor";
  /** What a reply put in the chat besides its words (Plan's choices and cards), shown inside that reply. */
  turnExtras?: (card: RunCard) => ReactNode;
}

export function AgentPanel({ emptyState, after, placeholder, aboveComposer, composerExtra, hideHeader, draft, composer, attachmentView, place = "editor", turnExtras }: AgentPanelProps = {}) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const panel = usePanel();
  const [text, setText] = useState("");
  const [attached, setAttached] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const running = panel.running();
  const [inThread] = useState(() => chatVersion() === "3");
  // Version 2, before anything is said: it asks the question itself, so it stands by it.
  const [walks] = useState(() => chatVersion() === "2");
  const working = useAtWork((state) => state.away);
  const checking = usePlanCheckPanelOpen();
  const asking = walks && !working && !checking && panel.cards.length === 0 && !panel.waiting && !emptyState;
  const [moreStarts, setMoreStarts] = useState(false);

  useEffect(() => installAgentPanel(), []);
  useEffect(() => { if (draft) { setText(draft.text); input.current?.focus(); } }, [draft]);
  // The chat follows what arrives (replies, steps, and the cards an offer puts below them) while the person is at the
  // bottom. Only the chat's own box scrolls: scrollIntoView would also scroll every box around it, the whole app
  // included (prompt 20's open bug, seen again in prompt 21).
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const toEnd = () => { const box = scroller.current; if (box) box.scrollTop = box.scrollHeight; };
  useEffect(() => {
    following.current = true;
    toEnd();
  }, [panel.cards.length, running?.steps.length]);
  useEffect(() => {
    const box = scroller.current;
    if (!box || typeof MutationObserver === "undefined") return;
    const onScroll = () => { following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 96; };
    const follow = () => { if (following.current) toEnd(); };
    const changes = new MutationObserver(follow);
    changes.observe(box, { childList: true, subtree: true, characterData: true });
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(follow);
    sizes?.observe(box);
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => { changes.disconnect(); sizes?.disconnect(); box.removeEventListener("scroll", onScroll); };
  }, []);

  const paired = bridge.status === "paired";
  const ready = paired && panel.cli?.state === "ready";
  const codex = panel.cli?.kind === "codex";
  const send = (words: string) => {
    if (!ready || running) return false;
    const prompt = attached.length ? `${words.trim()}\n\n${translateNow("Attached media, now in the project's media: {names}", { names: attached.join(", ") })}` : words;
    if (!panel.send(prompt)) return false;
    noteTheirWords(prompt);
    noteSaid(words);
    heard("");
    setText("");
    setAttached([]);
    return true;
  };
  const submit = () => { if (text.trim()) send(text); };
  const suggest = (words: string) => {
    if (send(words)) return;
    setText(words);
    input.current?.focus();
  };
  const attach = (files: FileList | readonly File[] | null) => {
    const picked = Array.from(files ?? []);
    if (!picked.length) return;
    void requestMediaImport(picked);
    setAttached((was) => [...was, ...picked.map(plainName).filter((name) => !was.includes(name))]);
  };
  const hint = t(MODES.find((item) => item.mode === panel.mode)?.hint ?? "");

  return (
    <section data-testid="agent-panel" aria-label={t("Chat")} className="cb-chat">
      {!hideHeader && <header className="cb-card-head">
        <span className="cb-sp" />
        <HistoryButton />
        <button type="button" className="cb-icon" data-testid="chat-new" aria-label={t("New chat")} title={t("New chat")} disabled={Boolean(running)} onClick={() => { panel.newChat(); }}>
          <Plus aria-hidden />
        </button>
      </header>}
      <div ref={scroller} className="cb-chat-scroll" data-testid="chat-scroll">
        {paired && <FixSteps />}
        {paired && panel.cli?.state === "checking" && <p className="cb-said">{t("Looking for Claude Code or Codex on this computer…")}</p>}
        {panel.cards.length === 0 && !panel.waiting && emptyState ? (
          <div data-testid="agent-panel-empty" className="cb-empty">{emptyState}</div>
        ) : panel.cards.length === 0 && !panel.waiting ? (
          <div data-testid="agent-panel-empty" className="cb-empty">
            {(inThread || asking) && <Cobble size={72} place="chat" />}
            <p>{t("What shall we change?")}</p>
            {SUGGESTIONS.slice(0, moreStarts ? undefined : 3).map(({ text: words, Icon }) => (
              <button key={words} type="button" className="cb-suggest" data-testid="chat-suggestion" onClick={() => suggest(t(words))}>
                <Icon aria-hidden />{t(words)}
              </button>
            ))}
            {!moreStarts && <button type="button" className="cb-suggest" data-quiet data-testid="chat-suggest-more" aria-label={t("More")} title={t("More")} onClick={() => setMoreStarts(true)}><ChevronDown aria-hidden /></button>}
          </div>
        ) : (
          <ol ref={list} className="cb-thread">
            {panel.cards.map((card, index) => <Turn key={card.id} card={card} cobble={inThread && !panel.waiting && index === panel.cards.length - 1} attachmentView={attachmentView} place={place} extras={turnExtras} />)}
            {panel.waiting && <WaitingTurn prompt={panel.waiting.prompt} />}
          </ol>
        )}
        {after}
      </div>
      {aboveComposer}
      <Perch inThread={inThread || asking}>{!composer && <AgentBridgeChip compact />}</Perch>
      {composer ?? (<>
      <div
        className="cb-composer"
        onMouseDown={focusInside}
        data-drop={dragging || undefined}
        onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); setDragging(false); attach(event.dataTransfer.files); }}
      >
        {attached.length > 0 && (
          <p className="cb-composer-note" data-testid="chat-attached">
            <Paperclip size={12} aria-hidden /><span className="min-w-0 flex-1 truncate">{attached.join(", ")}</span>
            <button type="button" className="cb-icon" data-small aria-label={t("Remove the attached media")} onClick={() => setAttached([])}><X aria-hidden /></button>
          </p>
        )}
        <textarea
          ref={input}
          data-testid="agent-panel-input"
          rows={2}
          value={text}
          placeholder={ready ? placeholder ?? t("Tell Cobble") : t("Connect Claude first")}
          title={hint}
          aria-label={t("Tell Cobble what to do")}
          className="select-text"
          onChange={(event) => { heard(event.target.value); setText(event.target.value); }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div className="cb-composer-bar">
          <input ref={filePicker} type="file" multiple hidden accept="video/*,audio/*,image/*" data-testid="chat-attach-input"
            onChange={(event) => { attach(event.target.files); event.target.value = ""; }} />
          <button type="button" className="cb-icon" data-testid="chat-attach" aria-label={t("Add media")} title={t("Add media (goes into the project too)")} onClick={() => filePicker.current?.click()}>
            <Paperclip aria-hidden />
          </button>
          <Picker testId="agent-panel-model" label={t("Model")} value={panel.model} disabled={codex}
            title={codex ? t("Codex picks its own model") : t("Model")}
            items={AGENT_MODELS.map((model) => ({ value: model.id, label: model.label, note: MODEL_NOTES[model.id] ? t(MODEL_NOTES[model.id]!) : undefined, testId: `agent-panel-model-${model.id}` }))}
            onPick={panel.setModel} />
          <Picker testId="agent-panel-mode" label={t("Mode")} value={panel.mode} title={hint}
            items={MODES.map((item) => ({ value: item.mode, label: t(item.label), note: t(item.note), testId: `agent-panel-mode-${item.mode}` }))}
            onPick={panel.setMode} />
          <ContextRing />
          <span className="cb-sp" />
          {composerExtra}
          {running ? (
            <button type="button" data-testid="agent-panel-stop" className="cb-send" aria-label={t("Stop")} title={t("Stop")} onClick={() => panel.stop(running.id)}><Square aria-hidden /></button>
          ) : (
            <button type="button" data-testid="agent-panel-send" aria-label={t("Send")} title={t("Send")} disabled={!ready || !text.trim()} className="cb-send" onClick={submit}><ArrowUp aria-hidden /></button>
          )}
        </div>
      </div>
      </>)}
    </section>
  );
}
