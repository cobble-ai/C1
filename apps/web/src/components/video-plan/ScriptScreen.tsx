/**
 * Script (prompt 17): a chat with the script beside it. Chat view is the default: the sidebar of videos on the left
 * (collapsible), the chat with the person's own agent in the middle, the script dock on the right once there is a
 * line. Doc view is the dock at full width: the script as a page, Cobble in the margin. A new video starts on one
 * centred start ("What happened this week?", prompt 18). With a brief, a stage strip tops the chat (Angle → Format &
 * hook → Script → Shots) and the dock holds the brief above the script. Everything works by hand with no agent connected.
 *
 * Panels appear only when they have something: the dock once there is a line, the Shot list tab once there are
 * shots, "Ready to film" once every line has words. Nobody arranges panels by hand.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PanelLeftOpen, PanelRightOpen, Redo2, Undo2 } from "lucide-react";
import { checkScript, estimateLength, openGapCount, type PlanBrief, type PlanLine, type ScriptWarning } from "@openreel/core";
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
import { goFilm } from "../../video-plan/journey-actions";
import "../editor/shell/shell.css";
import "./script/script.css";
import "./script/script2.css";
import { AskBox, currentSelection, type AskSelection } from "./script/AskBox";
import { ScriptChat } from "./script/ScriptChat";
import { type DocApi } from "./script/ScriptDoc";
import { ScriptDock, ScriptPage } from "./script/ScriptPanes";
import { ScriptSidebar } from "./script/ScriptSidebar";
import { ScriptStart } from "./script/ScriptStart";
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

/** Every line has words: the script can be filmed. */
export const readyToFilm = (lines: readonly PlanLine[]): boolean => lines.length > 0 && lines.every((l) => l.text.trim().length > 0);

/** With a brief, the script is ready to film from the Script stage on (the shots are planned, or being planned). */
export const briefReady = (brief: PlanBrief | undefined): boolean => !brief || brief.stage === "script" || brief.stage === "shots";

function ReadyToFilm({ lines, projectId, brief }: { lines: readonly PlanLine[]; projectId: string; brief: PlanBrief | undefined }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const gaps = openGapCount(lines);
  if (!readyToFilm(lines) || !briefReady(brief)) return null;
  const go = () => void flushAll().then(() => goFilm(projectId));
  return (
    <span className="cb-s2-ready">
      <button type="button" className={gaps ? "cb-script-btn" : "cb-script-btn cb-main"} data-solid={!gaps || undefined} data-testid="script-to-film" data-gaps={gaps || undefined}
        onClick={() => (gaps ? setAsking((on) => !on) : go())}>
        {gaps ? t(gaps === 1 ? "{count} gap left" : "{count} gaps left", { count: String(gaps) }) : t("Ready to film")}
      </button>
      {asking && gaps > 0 && (
        <span className="cb-s2-gapask" role="dialog" aria-label={t("Gaps left")} data-testid="script-gaps-ask">
          <p>{t(gaps === 1 ? "One fact is still missing. Film anyway? You can say it in your own words." : "Some facts are still missing. Film anyway? You can say them in your own words.")}</p>
          <span className="cb-s2-gapask-row">
            <button type="button" className="cb-script-btn" data-testid="script-gaps-fill" onClick={() => {
              setAsking(false);
              const line = lines.find((l) => openGapCount([l]) > 0);
              const gap = line?.gaps?.find((g) => line.text.includes(`[${g.label}]`));
              if (line && gap) openGapQuestion(line.id, gap.id);
            }}>{t("Fill it in")}</button>
            <button type="button" className="cb-script-btn" data-testid="script-gaps-go" onClick={go}>{t("Film anyway")}</button>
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
  const length = useMemo(() => estimateLength(lines, rate), [lines, rate]);
  const warnings = useMemo(() => checkScript({ lines, rules, seconds: length.seconds }), [lines, rules, length.seconds]);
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
  const dock = lines.length ? dockShown(view, lines.length) : brief || inspiration ? (view.dock === "closed" ? "closed" : "side") : "hidden";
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
  if (starting) main = <ScriptStart onWriteMyself={writeMyself} />;
  else if (dock === "full") main = <ScriptPage {...pane} agent={agent} onAsk={() => setAsk({ selection: currentSelection() })} />;
  else main = (
    <div className="cb-s2-work" data-dock={dock}>
      <ScriptChat />
      {dock === "side" && <ScriptDock {...pane} />}
    </div>
  );

  return (
    <div className="editor-shell cb-script cb-s2" data-testid="script-screen" data-view={starting ? "start" : view.view} data-dock={dock} data-phone={phone || undefined}>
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
        <ReadyToFilm lines={lines} projectId={projectId} brief={brief} />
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
