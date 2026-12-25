/**
 * Script (prompt 17): a chat with the script beside it. Chat view is the default: the sidebar of videos on the left
 * (collapsible), the chat with the person's own agent in the middle, the script dock on the right once there is a
 * line. Doc view is the dock at full width: the script as a page, Cobble in the margin. A new video starts on one
 * centred start ("What happened this week?", prompt 18). With a brief, a stage strip tops the chat (Angle → Format &
 * hook → Script → Shots) and the dock holds the brief above the script. Everything works by hand with no agent connected.
 *
 * Panels appear only when they have something: the dock once there is a line, the Shot list tab once there are
 * shots. "Ready to edit →" sits in the header on every stage (prompt 20). Nobody arranges panels by hand.
 */
import { StylePill } from "./script/StylePill";
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, PanelLeftOpen, PanelRightOpen, Redo2, Undo2 } from "lucide-react";
import { checkScript, estimateLength, openGapCount, placeholderTimeline, usableRadio, type PlanLine, type ScriptWarning } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../agent-bridge/client";
import { installAgentPanel, usePanel } from "../../agent-bridge/agent-panel";
import { useProjectStore } from "../../stores/project-store";
import { useVideoPlan } from "../../video-plan/plan-commands";
import { askAgentForSuggestion, askAgentToFix, agentReady, installScriptContext } from "../../video-plan/script-context";
import { createEmptyHook } from "../../video-plan/script-actions";
import { flushAll, useScriptUi } from "../../video-plan/script-store";
import { useScriptRules } from "../../video-plan/script-rules-store";
import { dockShown, isAskKey, isViewToggleKey, PHONE_MAX_WIDTH, sidebarOpen, useScriptView } from "../../video-plan/script-view-store";
import { openGapQuestion } from "../../video-plan/tiny-questions";
import { installSpeakingRateRecorder, useSpeakingRate } from "../../video-plan/speaking-rate-store";
import { goAddClips } from "../../video-plan/journey-actions";
import { readyToEditState } from "../../video-plan/ready-to-edit";
import { AgentBridgeChip } from "../../agent-bridge/AgentBridgeChip";
import { addPlanFiles } from "../../services/plan-refs/plan-refs";
import { usePlanRefs } from "../../stores/plan-refs-store";
import "../editor/shell/shell.css";
import "./script/script.css";
import "./script/script2.css";
import { AskBox, currentSelection, type AskSelection } from "./script/AskBox";
import { ScriptChat } from "./script/ScriptChat";
import { type DocApi } from "./script/ScriptDoc";
import { ScriptDock, ScriptPage } from "./script/ScriptPanes";
import { ScriptSidebar } from "./script/ScriptSidebar";
import { ScriptStart } from "./script/ScriptStart";
import { useAway } from "../../hooks/use-away";
import { PathBar } from "./PathBar";
import { installInstagram } from "../../services/instagram/install";

/** A line this long is worth a tighter version even when no rule is broken. */
const LONG_LINE_WORDS = 18;
/** The least time between suggestions the screen asks for by itself. */
const SUGGEST_EVERY_MS = 20_000;

function useWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

/**
 * Ready to edit →, at the right of the header on every Plan stage: quiet while planning, the one orange action once
 * the script has lines and no gaps. It opens New video (Clips) with the plan attached; with gaps or no plan it asks first.
 */
function ReadyToEdit({ lines, projectId }: { lines: readonly PlanLine[]; projectId: string }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const ready = readyToEditState(lines);
  const go = () => void flushAll().then(() => goAddClips(projectId));
  const box = useAway<HTMLSpanElement>(asking, () => setAsking(false));
  return (
    <span className="cb-s2-ready" ref={box}>
      <button type="button" className={ready.state === "ready" ? "cb-script-btn cb-main" : "cb-script-btn"} data-solid={ready.state === "ready" || undefined} data-quiet={ready.state === "no-plan" || undefined}
        data-testid="script-ready-edit" data-state={ready.state} aria-expanded={ready.state === "ready" ? undefined : asking}
        onClick={() => (ready.state === "ready" ? go() : setAsking((on) => !on))}>
        {ready.state === "no-plan" ? t("Edit without a plan") : <>{t("Ready to edit")} <ArrowRight aria-hidden /></>}
      </button>
      {asking && ready.state !== "ready" && (
        <span className="cb-s2-gapask" role="dialog" aria-label={t("Ready to edit")} data-testid="script-ready-ask">
          <p>{ready.state === "gaps"
            ? t(ready.gaps === 1 ? "1 gap left in the script. Edit anyway?" : "{count} gaps left in the script. Edit anyway?", { count: String(ready.gaps) })
            : t("No plan yet. Edit without one?")}</p>
          <span className="cb-s2-gapask-row">
            {ready.state === "gaps" ? (
              <>
                <button type="button" className="cb-script-btn" data-testid="script-ready-anyway" onClick={go}>{t("Edit anyway")}</button>
                <button type="button" className="cb-script-btn" data-testid="script-ready-fill" onClick={() => {
                  setAsking(false);
                  const line = lines.find((l) => openGapCount([l]) > 0);
                  const gap = line?.gaps?.find((g) => line.text.includes(`[${g.label}]`));
                  if (line && gap) openGapQuestion(line.id, gap.id);
                }}>{t("Fill it first")}</button>
              </>
            ) : (
              <>
                <button type="button" className="cb-script-btn" data-testid="script-ready-anyway" onClick={go}>{t("Edit without a plan")}</button>
                <button type="button" className="cb-script-btn" data-testid="script-ready-stay" onClick={() => setAsking(false)}>{t("Stay and plan")}</button>
              </>
            )}
          </span>
        </span>
      )}
    </span>
  );
}

export const ScriptScreen: React.FC<{ projectId?: string }> = () => {
  const t = useT();
  const state = useVideoPlan();
  const lines: readonly PlanLine[] = useMemo(() => state?.plan.lines ?? [], [state?.plan.lines]);
  const { rules } = useScriptRules();
  const rate = useSpeakingRate();
  const estimate = useMemo(() => estimateLength(lines, rate), [lines, rate]);
  // Prompt 23: once lines are read out (the radio edit), their real lengths count, here and in the on-line check.
  const radio = state?.radio;
  const spoken = useMemo(() => {
    const out: Record<string, number> = {};
    for (const line of lines) {
      const heard = usableRadio(line, radio);
      if (heard) out[line.id] = heard.seconds;
    }
    return out;
  }, [lines, radio]);
  const length = useMemo(() => (Object.keys(spoken).length ? { ...estimate, seconds: placeholderTimeline({ lines }, rate, radio).seconds } : estimate), [estimate, spoken, lines, rate, radio]);
  const warnings = useMemo(() => checkScript({ lines, rules, seconds: length.seconds, spokenSeconds: spoken }), [lines, rules, length.seconds, spoken]);
  const view = useScriptView();
  const width = useWidth();
  const phone = width <= PHONE_MAX_WIDTH;
  const sideOpen = sidebarOpen(view.sidebar, width);
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cliReady = usePanel((s) => s.cli?.state === "ready");
  const chatted = usePanel((s) => s.cards.length > 0);
  const agent = bridge.status === "paired" && cliReady;
  const projectId = useProjectStore((s) => s.project.id);
  const name = useProjectStore((s) => s.project.name);
  const [ask, setAsk] = useState<{ selection: AskSelection | null } | null>(null);
  const doc = useRef<DocApi | null>(null);
  const asked = useRef({ at: 0, text: new Map<string, string>() });
  const latest = useRef({ lines, warnings });
  latest.current = { lines, warnings };
  const brief = state?.plan.brief;
  // The dock shows once there is a brief or a line; a brief with no lines yet stays beside the chat. So does the
  // Inspiration tab once a link was pasted (prompt 19).
  const inspiration = view.inspirationOpen;
  const canvasOpen = view.tab === "canvas" && Boolean(view.canvasId);
  const dock = lines.length ? dockShown(view, lines.length) : brief || inspiration || canvasOpen ? (view.dock === "closed" ? "closed" : "side") : "hidden";
  const starting = lines.length === 0 && !chatted && !brief && !inspiration;

  // One user of the connection for as long as the screen is open, so the start can talk before the chat shows.
  useEffect(() => { installAgentPanel(); return startAgentBridge(); }, []);
  useEffect(() => installScriptContext(), []);
  useEffect(() => installInstagram(), []);
  useEffect(() => { installSpeakingRateRecorder(); }, []);
  // Leaving the screen: put what is being typed into the plan first.
  useEffect(() => () => { void flushAll(); }, []);
  // A suggestion belongs to the line it was made for; a different project has none.
  useEffect(() => () => useScriptUi.getState().setSuggestion(null), [projectId]);
  // The suggestion goes when its line's words change under it.
  useEffect(() => {
    const suggestion = useScriptUi.getState().suggestion;
    if (suggestion && !lines.some((l) => l.id === suggestion.lineId && l.text.trim() !== suggestion.text.trim())) useScriptUi.getState().setSuggestion(null);
  }, [lines]);
  // Doc view with no line (a new video): show the start or the chat instead.
  useEffect(() => { if (!lines.length && view.view === "doc" && chatted) view.set({ view: "chat" }); }, [lines.length, view, chatted]);

  // ⌘\ switches Chat ↔ Doc; ⌘K opens the ask box.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isViewToggleKey(event)) {
        if (!latest.current.lines.length) return;
        event.preventDefault();
        void flushAll();
        useScriptView.getState().toggle();
      } else if (isAskKey(event)) {
        if (document.querySelector("[data-testid='ask-box']")) return;
        event.preventDefault();
        setAsk({ selection: currentSelection() });
      }
    };
    // Capture, so the editor's ⌘K search palette (App.tsx skips a handled key) never opens over the script.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  /** The person paused on a line (about 1.5 seconds, no typing). Ask for one rewrite when it would help. */
  const onPause = useCallback((lineId: string) => {
    const { lines: now, warnings: warned } = latest.current;
    const line = now.find((l) => l.id === lineId);
    if (!line || !agentReady() || useScriptUi.getState().suggestion) return;
    const own = warned.filter((w) => w.lineId === lineId && w.fixable);
    const long = line.text.trim().split(/\s+/).length > LONG_LINE_WORDS;
    if (!own.length && !long) return;
    const book = asked.current;
    if (book.text.get(lineId) === line.text || Date.now() - book.at < SUGGEST_EVERY_MS) return;
    if (askAgentForSuggestion(line, own.length ? own.map((w) => w.message).join(" ") : "It is long; tighten it.")) {
      book.text.set(lineId, line.text);
      book.at = Date.now();
    }
  }, []);

  const onFix = useCallback((line: PlanLine, warning: ScriptWarning) => { askAgentToFix(line, warning); }, []);
  const onGap = useCallback((lineId: string, gapId: string) => openGapQuestion(lineId, gapId), []);
  const undo = () => void flushAll().then(() => useProjectStore.getState().undo());
  const redo = () => void flushAll().then(() => useProjectStore.getState().redo());
  const writeMyself = () => void createEmptyHook().then((id) => {
    useScriptView.getState().set({ view: "doc" });
    // Focus the hook the moment the page is there, once: never later, or it would pull the cursor from a line typed since.
    let tries = 0;
    const focusWhenMounted = () => {
      if (doc.current) doc.current.focusLine(id);
      else if (++tries < 30) requestAnimationFrame(focusWhenMounted);
    };
    requestAnimationFrame(focusWhenMounted);
  });
  const pane = { state, lines, warnings, seconds: length.seconds, rate, onPause, onGap, onFix: agent ? onFix : undefined, docRef: doc };

  let main: React.ReactNode;
  if (starting) main = <ScriptStart onWriteMyself={writeMyself} pill={<StylePill />} />;
  else if (dock === "full") main = <ScriptPage {...pane} agent={agent} onAsk={() => setAsk({ selection: currentSelection() })} />;
  else main = (
    <div className="cb-s2-work" data-dock={dock}>
      <ScriptChat />
      {dock === "side" && <ScriptDock {...pane} />}
    </div>
  );

  return (
    <div className="editor-shell cb-script cb-s2" data-testid="script-screen"
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={(event) => {
        // Files dropped anywhere on Plan are references for Claude, attached to the message being written. Never clips.
        if (event.defaultPrevented || !event.dataTransfer.files.length) return;
        event.preventDefault();
        usePlanRefs.getState().attach(addPlanFiles(event.dataTransfer.files, projectId).map((ref) => ref.id));
      }} data-view={starting ? "start" : view.view} data-dock={dock} data-phone={phone || undefined}>
      <header className="cb-s2-bar">
        {!sideOpen && (
          <button type="button" className="cb-s2-icon" data-testid="script-sidebar-open" aria-label={t("Show your videos")} title={t("Show your videos")} onClick={() => view.setSidebar(true)}><PanelLeftOpen aria-hidden /></button>
        )}
        <h1 className="cb-s2-title" data-testid="script-title">{name || t("Untitled video")}</h1>
        <span className="cb-sp" />
        {dock === "closed" && (lines.length > 0 || brief || inspiration) && (
          <button type="button" className="cb-script-btn" data-testid="script-dock-open" onClick={() => view.set({ dock: "side" })}><PanelRightOpen aria-hidden /> {t("Script")} · {lines.length}</button>
        )}
        {lines.length > 0 && (
          <span className="cb-s2-seg" role="group" aria-label={t("View")} title={t("Switch view (⌘\\)")}>
            <button type="button" data-testid="script-view-chat" aria-pressed={view.view === "chat"} onClick={() => view.view !== "chat" && view.toggle()}>{t("Chat")}</button>
            <button type="button" data-testid="script-view-doc" aria-pressed={view.view === "doc"} onClick={() => { if (view.view !== "doc") { void flushAll(); view.toggle(); } }}>{t("Doc")}</button>
          </span>
        )}
        {lines.length > 0 && (
          <>
            <button type="button" className="cb-s2-icon" data-testid="script-undo" onClick={undo} aria-label={t("Undo")} title={t("Undo")}><Undo2 aria-hidden /></button>
            <button type="button" className="cb-s2-icon" data-testid="script-redo" onClick={redo} aria-label={t("Redo")} title={t("Redo")}><Redo2 aria-hidden /></button>
          </>
        )}
        <span className="cb-s2-conn"><AgentBridgeChip compact /></span>
        <ReadyToEdit lines={lines} projectId={projectId} />
      </header>
      <PathBar current="plan" />
      <div className="cb-s2-body" data-sidebar={sideOpen || undefined}>
        {sideOpen && <ScriptSidebar onClose={() => view.setSidebar(false)} />}
        {sideOpen && phone && <div className="cb-s2-scrim" onClick={() => view.setSidebar(false)} />}
        <main className="cb-s2-main">{main}</main>
      </div>
      {ask && <AskBox selection={ask.selection} onClose={() => setAsk(null)} />}
    </div>
  );
};
