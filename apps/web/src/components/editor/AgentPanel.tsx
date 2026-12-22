import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ArrowUp, Ban, Captions, Check, ChevronDown, CircleAlert, Copy, CornerDownRight, History, LayoutGrid, ListChecks, MessageSquare,
  Paperclip, Plus, RotateCcw, Scissors, Smartphone, Square, Star, Undo2, X,
} from "lucide-react";
import type { AgentMode, AgentModelId } from "@openreel/agent-bridge/protocol";
import { AGENT_MODELS } from "@openreel/agent-bridge";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { chatContext, installAgentPanel, openVersion, usePanel, type PanelStep, type RunCard } from "../../agent-bridge/agent-panel";
import { AgentBridgeChip } from "../../agent-bridge/AgentBridgeChip";
import { requestMediaImport } from "../../services/import-request";
import { useProjectStore } from "../../stores/project-store";
import { useVersions } from "../../stores/versions-store";
import { AgentStatus } from "./AgentStatus";
import { useT } from "@openreel/i18n/react";
import { noteSaid } from "../../services/style-notes";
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

/** The most steps a reply shows before folding the rest. */
const SHOWN_STEPS = 4;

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
      <code className="min-w-0 flex-1 select-text truncate font-mono text-[12px] text-fg">{text}</code>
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
      <button type="button" data-testid="agent-panel-check" className="cb-chip mt-2" onClick={check}>{t("Check again")}</button>
    </div>
  );
}

function StepLine({ step }: { step: PanelStep }) {
  const icon = step.state === "done" ? <Check size={12} />
    : step.state === "refused" ? <Ban size={12} />
      : step.state === "not-done" ? <X size={12} />
        : <span className="cb-pulse" />;
  return (
    <li data-testid="agent-card-step" data-state={step.state} className="cb-step">
      <span className="cb-step-icon">{icon}</span>
      <span className="min-w-0">{step.words}{step.state === "running" ? "…" : ""}{step.reason && <span className="block">{step.reason}</span>}</span>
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

function Reply({ card, onContinue, attachmentView }: { card: RunCard; onContinue: (card: RunCard) => void; attachmentView?: AgentPanelProps["attachmentView"] }) {
  const t = useT();
  const panel = usePanel();
  const versions = useVersions((state) => state.set);
  // Re-read the undo stack when the history changes.
  useProjectStore((state) => state.project);
  const live = card.state === "starting" || card.state === "running";
  const now = useNow(live);
  const [allSteps, setAllSteps] = useState(false);
  const busy = Boolean(panel.running());
  const applyVersion = card.apply?.versionId ? versions.versions.find((version) => version.id === card.apply?.versionId) : undefined;
  const result = card.result ?? "";
  const folded = !allSteps && card.steps.length > SHOWN_STEPS ? card.steps.length - SHOWN_STEPS : 0;
  const steps = folded ? card.steps.slice(-SHOWN_STEPS) : card.steps;
  const canUndo = panel.canUndo(card.id);
  const showChange = !live && !card.fromTerminal && Boolean(card.changeWords);
  return (
    <li data-testid="agent-card" data-state={card.state} data-run-id={card.id} data-session={card.sessionId} className="cb-turn">
      <p className="cb-msg-user">
        {card.apply ? <span className="text-fg-2">{card.apply.versionName ? t("Apply the plan in “{name}”:", { name: card.apply.versionName }) : t("Apply the plan:")} </span> : null}
        {card.fromTerminal ? card.prompt : card.apply ? card.plan?.summary ?? card.prompt : card.prompt}
      </p>
      {card.attachments?.length && attachmentView ? attachmentView(card.attachments) : null}
      <div className="cb-msg-agent">
        <p data-testid="agent-card-status" role="status" className="cb-reply-status">
          {live && <span className="cb-pulse" />}
          {(card.state === "failed" || card.state === "stopped") && <CircleAlert size={12} aria-hidden />}
          <span className="min-w-0 truncate">{statusOf(card, now)}</span>
        </p>
        {steps.length > 0 && (
          <ul className="cb-steps">
            {folded > 0 && (
              <li><button type="button" data-testid="agent-card-details" className="cb-link-quiet" aria-expanded={false} onClick={() => setAllSteps(true)}>
                {folded === 1 ? t("1 earlier step") : t("{count} earlier steps", { count: folded })}
              </button></li>
            )}
            {steps.map((step) => <StepLine key={step.id} step={step} />)}
          </ul>
        )}
        {live && card.said && <p className="cb-said">{card.said}</p>}
        {card.denied && <p data-testid="agent-card-denied" className="cb-said">{t("Cobble's bridge didn't allow that tool. Restart the bridge, then try again.")}</p>}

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

        {!live && !card.fromTerminal && result && <p data-testid="agent-card-result" className="cb-result">{result}</p>}
        {!live && card.signedOut && <p className="cb-said">{t("{name} is not signed in. See the steps above.", { name: card.agent })}</p>}

        {showChange && (
          <div className="cb-differs">
            <h4>{t("What changed")}</h4>
            <p data-testid="agent-card-change">{card.undone ? t("Undone.") : card.plan && !card.appliedBy && !card.edits ? t("Nothing has changed yet. Apply the plan to make these edits.") : card.changeWords}</p>
          </div>
        )}

        <div className="cb-row-actions">
          {live && <button type="button" data-testid="agent-card-stop" className="cb-chip" onClick={() => panel.stop(card.id)}><Square size={12} aria-hidden /> {t("Stop")}</button>}
          {canUndo && (
            <button type="button" data-testid="agent-card-undo" className="cb-chip" onClick={() => panel.undo(card.id)}>
              <Undo2 size={12} aria-hidden /> {card.apply?.versionId ? t("Undo (remove the new version)") : t("Undo this request")}
            </button>
          )}
          {applyVersion && !card.undone && !live && versions.currentId !== applyVersion.id && (
            <button type="button" className="cb-chip" onClick={() => openVersion(applyVersion.id)}>{t("Open the new version")}</button>
          )}
          {!live && !card.fromTerminal && <button type="button" data-testid="agent-card-retry" disabled={busy} className="cb-chip" onClick={() => panel.retry(card.id)}><RotateCcw size={12} aria-hidden /> {t("Retry")}</button>}
          {!live && card.sessionId && !card.apply && <button type="button" data-testid="agent-card-continue" disabled={busy} className="cb-chip" onClick={() => onContinue(card)}><CornerDownRight size={12} aria-hidden /> {t("Continue")}</button>}
        </div>
      </div>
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
}

export function AgentPanel({ emptyState, after, placeholder, aboveComposer, composerExtra, hideHeader, draft, composer, attachmentView }: AgentPanelProps = {}) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const panel = usePanel();
  const [text, setText] = useState("");
  const [attached, setAttached] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [continuing, setContinuing] = useState<RunCard | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const running = panel.running();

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
    if (!panel.send(prompt, continuing?.sessionId ? { resume: continuing.sessionId } : undefined)) return false;
    noteSaid(words);
    setText("");
    setAttached([]);
    setContinuing(null);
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
        {/* The chat is the person's own Claude: labelled so, never with the mascot. */}
        <h3><MessageSquare aria-hidden />{t("Claude")}</h3>
        <span className="cb-sp" />
        <HistoryButton />
        <button type="button" className="cb-icon" data-testid="chat-new" aria-label={t("New chat")} title={t("New chat")} disabled={Boolean(running)} onClick={() => { panel.newChat(); setContinuing(null); }}>
          <Plus aria-hidden />
        </button>
      </header>}
      <div ref={scroller} className="cb-chat-scroll" data-testid="chat-scroll">
        {paired && <FixSteps />}
        {paired && panel.cli?.state === "checking" && <p className="cb-said">{t("Looking for Claude Code or Codex on this computer…")}</p>}
        {panel.cards.length === 0 && emptyState ? (
          <div data-testid="agent-panel-empty" className="cb-empty">{emptyState}</div>
        ) : panel.cards.length === 0 ? (
          <div data-testid="agent-panel-empty" className="cb-empty">
            <p>{t("Ask anything, or start with:")}</p>
            {SUGGESTIONS.map(({ text: words, Icon }) => (
              <button key={words} type="button" className="cb-suggest" data-testid="chat-suggestion" onClick={() => suggest(t(words))}>
                <Icon aria-hidden />{t(words)}
              </button>
            ))}
          </div>
        ) : (
          <ol ref={list} className="cb-thread">
            {panel.cards.map((card) => <Reply key={card.id} card={card} attachmentView={attachmentView} onContinue={(item) => { setContinuing(item); input.current?.focus(); }} />)}
          </ol>
        )}
        {after}
      </div>
      <AgentStatus />
      {aboveComposer}
      {composer ?? (<>
      <div
        className="cb-composer"
        data-drop={dragging || undefined}
        onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); setDragging(false); attach(event.dataTransfer.files); }}
      >
        {continuing && (
          <p className="cb-composer-note">
            <CornerDownRight size={12} aria-hidden /> <span className="min-w-0 flex-1 truncate">{t("Continuing “{prompt}”", { prompt: continuing.prompt })}</span>
            <button type="button" className="cb-icon" data-small aria-label={t("Start fresh instead")} onClick={() => setContinuing(null)}><X aria-hidden /></button>
          </p>
        )}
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
          placeholder={ready ? placeholder ?? t("Ask, or type what to change") : t("Your agent is not ready yet.")}
          title={hint}
          aria-label={t("What should the agent do?")}
          className="select-text"
          onChange={(event) => setText(event.target.value)}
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
      <AgentBridgeChip />
      </>)}
    </section>
  );
}
