/**
 * Script: write the video before filming. A line-by-line script doc in the middle, the Script check on the right and
 * the chat with the person's own agent on the left (collapsible). Everything works by hand with no agent connected.
 *
 * Why the chat is a column on the left and not a drawer: the editor's agent panel already is a left column, so the
 * same chat sits in the same place on both screens, and a drawer would cover the rows the agent is writing.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Redo2, Undo2, ListChecks } from "lucide-react";
import { checkScript, estimateLength, lengthWords, rateSource, type PlanLine, type ScriptWarning } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { usePanel } from "../../agent-bridge/agent-panel";
import { useProjectStore } from "../../stores/project-store";
import { useVideoPlan } from "../../video-plan/plan-commands";
import { askAgentForSuggestion, askAgentToFix, agentReady, installScriptContext } from "../../video-plan/script-context";
import { flushAll, useScriptUi } from "../../video-plan/script-store";
import { useScriptRules } from "../../video-plan/script-rules-store";
import { installSpeakingRateRecorder, useSpeakingRate } from "../../video-plan/speaking-rate-store";
import "../editor/shell/shell.css";
import "./script/script.css";
import { ScriptChat } from "./script/ScriptChat";
import { ScriptCheckPanel } from "./script/ScriptCheckPanel";
import { ScriptDoc, type DocApi } from "./script/ScriptDoc";
import { ShotChecklist } from "./script/ShotChecklist";
import { PathBar } from "./PathBar";
import { goFilm } from "../../video-plan/journey-actions";

/** A line this long is worth a tighter version even when no rule is broken. */
const LONG_LINE_WORDS = 18;
/** The least time between suggestions the screen asks for by itself. */
const SUGGEST_EVERY_MS = 20_000;

export const ScriptScreen: React.FC<{ projectId?: string }> = () => {
  const t = useT();
  const state = useVideoPlan();
  const lines: readonly PlanLine[] = useMemo(() => state?.plan.lines ?? [], [state?.plan.lines]);
  const { rules, keptWith, styleName } = useScriptRules();
  const rate = useSpeakingRate();
  const length = useMemo(() => estimateLength(lines, rate), [lines, rate]);
  const warnings = useMemo(() => checkScript({ lines, rules, seconds: length.seconds }), [lines, rules, length.seconds]);
  const [chatOpen, setChatOpen] = useState(true);
  const [shots, setShots] = useState(false);
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const running = usePanel((s) => Boolean(s.running()));
  const cliReady = usePanel((s) => s.cli?.state === "ready");
  const canFix = bridge.status === "paired" && cliReady && !running;
  const projectId = useProjectStore((s) => s.project.id);
  const doc = useRef<DocApi | null>(null);
  const asked = useRef({ at: 0, text: new Map<string, string>() });
  const latest = useRef({ lines, warnings });
  latest.current = { lines, warnings };

  useEffect(() => installScriptContext(), []);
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
  const undo = () => void flushAll().then(() => useProjectStore.getState().undo());
  const redo = () => void flushAll().then(() => useProjectStore.getState().redo());

  return (
    <div className="editor-shell cb-script" data-testid="script-screen" style={{ ["--cb-script-cols" as string]: `${chatOpen ? "minmax(280px, 360px)" : "52px"} minmax(0, 1fr) minmax(240px, 300px)` }}>
      <header className="cb-script-bar">
        <a href="#/home">{t("Home")}</a>
        <h1>{t("Script")}</h1>
        <span className="cb-script-length" data-testid="script-length" title={rateSource(rate)}>
          {lines.length ? <>{t("About")} <strong>{lengthWords(length.seconds)}</strong> · {length.words} {t("words")} · </> : null}
          <span data-testid="script-rate" data-source={rate.source}>{rate.source === "measured" ? t("{rate} words a second, measured from {count} of your clips", { rate: rate.wordsPerSecond, count: rate.clips }) : t("{rate} words a second, the usual rate", { rate: rate.wordsPerSecond })}</span>
        </span>
        <span style={{ flex: 1 }} />
        <button type="button" className="cb-script-btn" data-testid="script-undo" onClick={undo} aria-label={t("Undo")} title={t("Undo")}><Undo2 aria-hidden /></button>
        <button type="button" className="cb-script-btn" data-testid="script-redo" onClick={redo} aria-label={t("Redo")} title={t("Redo")}><Redo2 aria-hidden /></button>
        <button type="button" className="cb-script-btn" data-testid="script-shots-toggle" aria-pressed={shots} onClick={() => setShots((on) => !on)}><ListChecks aria-hidden /> {t("Shot checklist")}</button>
        <button type="button" className="cb-script-btn cb-main" data-solid data-testid="script-to-film" disabled={!lines.length} title={lines.length ? undefined : t("Write a line first.")} onClick={() => void flushAll().then(() => goFilm(projectId))}>{t("Ready to film")}</button>
      </header>
      <PathBar current="plan" />
      <div className="cb-script-body">
        <ScriptChat open={chatOpen} onToggle={() => setChatOpen((open) => !open)} />
        <section className="cb-script-card" aria-label={shots ? t("Shot checklist") : t("Script")}>
          <div className="cb-script-scroll">
            {shots ? <ShotChecklist state={state} /> : <ScriptDoc lines={lines} warnings={warnings} onPause={onPause} apiRef={doc} />}
          </div>
        </section>
        <ScriptCheckPanel
          lines={lines}
          warnings={warnings}
          rules={rules}
          keptWith={keptWith}
          styleName={styleName}
          canFix={canFix}
          onGo={(id) => { setShots(false); window.setTimeout(() => doc.current?.focusLine(id), 0); }}
          onFix={onFix}
        />
      </div>
    </div>
  );
};
