/**
 * Prompt 23: "See it as a video". The plan played as an animatic before any filming: one card per line on the A-roll
 * (the speaker) or the B-roll (a screen or a picture over the voice), each showing the line's words, the shot drawn
 * as a frame and the shot note, with captions in the video's shape. Moving a card moves the line in the plan.
 *
 * The radio edit times it: "Read it out" shows one line at a time (Film view's prompter) and records it when the
 * person presses record; "Have it read" uses one of the computer's voices. Either sets the card's length.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mic, Pause, Play, Square } from "lucide-react";
import { captionAt, cardAt, clockTime, lengthWords, prompterWords, radioIsVoiceOver, type PlaceholderTimeline, type PreviewCard } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { useVideoPlan } from "../../../video-plan/plan-commands";
import { moveCard, radioAudio, saveRadioLine, saveRadioLines, setVoiceOver, unreadLines, usePlaceholderTimeline } from "../../../video-plan/preview";
import { checkRecording, LineRecorder, listVoices, sayLine, spokenSeconds, type RadioVoice } from "../../../video-plan/radio-edit";
import { usePreviewUi } from "../../../video-plan/preview-ui";
import { acceptProposal, comparableReels, comparisonFor, declineProposal, openCompare, proposePacing, useCompare } from "../../../video-plan/pacing";
import { agentReady } from "../../../video-plan/script-context";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { useInspirationStore } from "../../../stores/inspiration-store";
import { LayoutIcon } from "./LayoutIcon";
import "./preview.css";

function accentWord(accent: string, t: ReturnType<typeof useT>): string {
  switch (accent) {
    case "American": return t("American");
    case "British": return t("British");
    case "Australian": return t("Australian");
    case "Irish": return t("Irish");
    default: return accent;
  }
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** The video's shape from the project (vertical unless the project says otherwise). */
function useShape(): { w: number; h: number } {
  const width = useProjectStore((s) => s.project.settings?.width ?? 1080);
  const height = useProjectStore((s) => s.project.settings?.height ?? 1920);
  return width > 0 && height > 0 ? { w: width, h: height } : { w: 1080, h: 1920 };
}

function Screen({ timeline, time }: { timeline: PlaceholderTimeline; time: number }) {
  const t = useT();
  const shape = useShape();
  const card = cardAt(timeline, time);
  const caption = captionAt(timeline, time);
  return (
    <div className="cb-pv-screen" data-testid="preview-screen" data-line-id={card?.lineId} style={{ aspectRatio: `${shape.w} / ${shape.h}` }}>
      {card ? (
        <>
          <span className="cb-pv-label">{card.label} · {card.roll === "a" ? t("A-roll") : t("B-roll")}</span>
          <span className="cb-pv-frame" aria-hidden><LayoutIcon layout={card.layout} /></span>
          {card.shotNote && <span className="cb-pv-note" data-testid="preview-shot-note">{card.shotNote}</span>}
          {caption && <span className="cb-pv-caption" data-testid="preview-caption">{caption.text}</span>}
        </>
      ) : (
        <span className="cb-pv-note">{t("Write a line to see it here.")}</span>
      )}
    </div>
  );
}

function Strip({ timeline, time, onSeek, scale }: { timeline: PlaceholderTimeline; time: number; onSeek: (seconds: number) => void; scale?: number }) {
  const t = useT();
  const state = useVideoPlan();
  const [drag, setDrag] = useState<number | null>(null);
  const total = Math.max(1, scale ?? timeline.seconds);
  const built = Boolean(state?.built);
  const missing = new Set((state?.matches ?? []).filter((m) => m.status === "missing").map((m) => m.lineId));
  const cardButton = (card: PreviewCard, index: number) => {
    const still = built && missing.has(card.lineId);
    return (
      <button
        key={card.lineId}
        type="button"
        className="cb-pv-card"
        data-testid="preview-card"
        data-line-id={card.lineId}
        data-roll={card.roll}
        data-timing={card.timing}
        data-seconds={card.seconds}
        data-still={still || undefined}
        draggable
        style={{ left: `${(card.start / total) * 100}%`, width: `${(card.seconds / total) * 100}%` }}
        aria-label={t("{label}, {seconds} s. Alt and an arrow key moves it.", { label: card.label, seconds: card.seconds.toFixed(1) })}
        onClick={() => onSeek(card.start)}
        onKeyDown={(event) => {
          if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
          event.preventDefault();
          void moveCard(index, index + (event.key === "ArrowLeft" ? -1 : 1));
        }}
        onDragStart={(event) => { setDrag(index); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", card.lineId); }}
        onDragOver={(event) => { if (drag !== null) event.preventDefault(); }}
        onDrop={(event) => { event.preventDefault(); if (drag !== null) void moveCard(drag, index); setDrag(null); }}
        onDragEnd={() => setDrag(null)}
      >
        <b>{card.label}</b>
        <small>{still ? t("Still to film") : card.timing === "spoken" ? t("{seconds} s read", { seconds: card.seconds.toFixed(1) }) : t("about {seconds} s", { seconds: card.seconds.toFixed(1) })}</small>
      </button>
    );
  };
  return (
    <div className="cb-pv-strip" data-testid="preview-strip">
      {(["a", "b"] as const).map((roll) => (
        <div key={roll} className="cb-pv-row" data-roll={roll}>
          <span className="cb-pv-rowname">{roll === "a" ? t("A-roll") : t("B-roll")}</span>
          <div className="cb-pv-track">
            {timeline.cards.map((card, index) => (card.roll === roll ? cardButton(card, index) : null))}
            <span className="cb-pv-head" aria-hidden style={{ left: `${(Math.min(time, total) / total) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Plays the cards on a clock; while a card with radio audio is on screen, its audio plays as a guide. */
function usePlayer(timeline: PlaceholderTimeline) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frame = useRef(0);
  const started = useRef({ at: 0, from: 0 });
  const audio = useRef<HTMLAudioElement | null>(null);
  const audioLine = useRef<string | undefined>(undefined);
  const stopAudio = () => { audio.current?.pause(); audio.current = null; audioLine.current = undefined; };
  useEffect(() => () => { cancelAnimationFrame(frame.current); stopAudio(); }, []);
  useEffect(() => {
    if (!playing) { cancelAnimationFrame(frame.current); stopAudio(); return; }
    started.current = { at: performance.now(), from: time >= timeline.seconds ? 0 : time };
    const tick = () => {
      const now = started.current.from + (performance.now() - started.current.at) / 1000;
      if (now >= timeline.seconds) { setTime(timeline.seconds); setPlaying(false); return; }
      setTime(now);
      const card = cardAt(timeline, now);
      if (card && card.lineId !== audioLine.current) {
        stopAudio();
        audioLine.current = card.lineId;
        if (card.timing === "spoken") void radioAudio(card.lineId).then((blob) => {
          if (!blob || audioLine.current !== card.lineId) return;
          const element = new Audio(URL.createObjectURL(blob));
          audio.current = element;
          void element.play().catch(() => undefined);
        });
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
    // The clock restarts only when play is pressed or the timeline changes under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, timeline]);
  const seek = useCallback((seconds: number) => { setTime(seconds); started.current = { at: performance.now(), from: seconds }; stopAudio(); }, []);
  return { time, playing, toggle: () => setPlaying((on) => !on), seek };
}

type ReadStep =
  | { kind: "idle" }
  | { kind: "ready"; index: number }
  | { kind: "recording"; index: number }
  | { kind: "checking"; index: number }
  | { kind: "different"; index: number; heard: string; blob: Blob; seconds: number };

/** "Read it out": Film view's one-line prompter over the plan, recording a line each time record is pressed. */
function ReadItOut({ timeline, onClose }: { timeline: PlaceholderTimeline; onClose: () => void }) {
  const t = useT();
  const lines = useMemo(() => timeline.cards.filter((card) => card.text), [timeline.cards]);
  const firstUnread = Math.max(0, lines.findIndex((card) => card.timing !== "spoken"));
  const [step, setStep] = useState<ReadStep>({ kind: "ready", index: firstUnread });
  const [error, setError] = useState("");
  const recorder = useRef<LineRecorder | null>(null);
  useEffect(() => () => recorder.current?.release(), []);
  const index = step.kind === "idle" ? 0 : step.index;
  const card = lines[index];
  const next = () => setStep(index + 1 < lines.length ? { kind: "ready", index: index + 1 } : { kind: "idle" });

  const keep = async (blob: Blob, seconds: number, heard?: string, kept?: boolean) => {
    await saveRadioLine({ lineId: card.lineId, audio: blob, seconds, by: "person", heard, kept });
    next();
  };
  const record = async () => {
    setError("");
    recorder.current = new LineRecorder();
    try {
      await recorder.current.start();
      setStep({ kind: "recording", index });
    } catch (e) {
      recorder.current.release();
      setError(e instanceof DOMException && e.name === "NotAllowedError" ? t("The microphone is not allowed. Allow it and try again.") : t("The microphone could not start. Check it is plugged in, then try again."));
    }
  };
  const stop = async () => {
    const blob = await recorder.current!.stop();
    setStep({ kind: "checking", index });
    let seconds = 0;
    try { seconds = await spokenSeconds(blob); } catch { seconds = 0; }
    if (!(seconds > 0)) { setError(t("Nothing was heard. Try that line again.")); setStep({ kind: "ready", index }); return; }
    const check = await checkRecording(blob, card.text, card.lineId);
    if (check?.different) setStep({ kind: "different", index, heard: check.heard, blob, seconds });
    else await keep(blob, seconds, check?.heard);
  };

  if (!card || step.kind === "idle") {
    return (
      <div className="cb-pv-read" data-testid="preview-read" data-state="done">
        <p>{t("Every line is read. The cards now run as long as you said them.")}</p>
        <button type="button" className="cb-script-btn" data-testid="preview-read-close" onClick={onClose}>{t("Done")}</button>
      </div>
    );
  }
  return (
    <div className="cb-pv-read" data-testid="preview-read" data-state={step.kind} data-line-id={card.lineId}>
      <span className="cb-s2-muted">{t("{label} · {done} of {count}", { label: card.label, done: String(index + 1), count: String(lines.length) })}</span>
      <p className="cb-pv-prompter" data-testid="preview-prompter">{card.text}</p>
      <span className="cb-s2-muted">{t("{count} words", { count: String(prompterWords(card)) })}</span>
      {step.kind === "different" ? (
        <div className="cb-pv-ask" role="alertdialog" data-testid="preview-different" aria-label={t("That sounded different from the script. Keep it, or redo?")}>
          <p>{t("That sounded different from the script. Keep it, or redo?")}</p>
          {step.heard && <p className="cb-s2-muted">{t("Heard: “{words}”", { words: step.heard })}</p>}
          <span className="cb-pv-row-buttons">
            <button type="button" className="cb-script-btn" data-testid="preview-keep" onClick={() => void keep(step.blob, step.seconds, step.heard, true)}>{t("Keep it")}</button>
            <button type="button" className="cb-script-btn" data-testid="preview-redo" onClick={() => setStep({ kind: "ready", index })}>{t("Redo")}</button>
          </span>
        </div>
      ) : (
        <span className="cb-pv-row-buttons">
          {step.kind === "recording" ? (
            <button type="button" className="cb-script-btn" data-testid="preview-stop" onClick={() => void stop()}><Square aria-hidden /> {t("Stop")}</button>
          ) : (
            <button type="button" className="cb-script-btn" data-testid="preview-record" disabled={step.kind === "checking"} onClick={() => void record()}><Mic aria-hidden /> {step.kind === "checking" ? t("Listening back…") : card.timing === "spoken" ? t("Record again") : t("Record this line")}</button>
          )}
          <button type="button" className="cb-script-btn" data-testid="preview-skip" disabled={step.kind !== "ready"} onClick={next}>{t("Skip")}</button>
          <button type="button" className="cb-script-btn" data-testid="preview-read-close" onClick={() => { recorder.current?.release(); onClose(); }}>{t("Stop reading")}</button>
        </span>
      )}
      {error && <p className="cb-pv-error" role="alert">{error}</p>}
    </div>
  );
}

/** "Have it read": the computer's voices (2 or 3), reading the lines not read yet. */
function HaveItRead({ timeline }: { timeline: PlaceholderTimeline }) {
  const t = useT();
  const [voices, setVoices] = useState<RadioVoice[] | null>(null);
  const [voice, setVoice] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void listVoices().then((list) => { if (!live) return; setVoices(list); setVoice((v) => v || list[0]?.id || ""); });
    return () => { live = false; };
  }, []);
  if (voices === null) return null;
  if (!voices.length) return <p className="cb-s2-muted" data-testid="preview-no-voice">{t("No voice on this computer yet. Record it yourself instead.")}</p>;
  const todo = unreadLines(timeline);
  const read = async (ids: readonly string[]) => {
    setError("");
    const saved = [];
    try {
      for (const [i, id] of ids.entries()) {
        const card = timeline.cards.find((c) => c.lineId === id);
        if (!card?.text) continue;
        setBusy(t("Reading line {done} of {count}…", { done: String(i + 1), count: String(ids.length) }));
        const audio = await sayLine(card.text, voice);
        saved.push({ lineId: id, audio, seconds: await spokenSeconds(audio).catch(() => 0), by: "voice" as const, voice });
      }
      await saveRadioLines(saved.filter((s) => s.seconds > 0));
    } catch (e) {
      if (saved.length) await saveRadioLines(saved.filter((s) => s.seconds > 0));
      setError(e instanceof Error ? e.message : t("The voice could not read that line. Try again."));
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="cb-pv-voices" data-testid="preview-voices">
      <span className="cb-s2-muted">{t("Have it read by")}</span>
      <span role="radiogroup" aria-label={t("Voice")} className="cb-pv-row-buttons">
        {voices.map((v) => (
          <button key={v.id} type="button" role="radio" aria-checked={voice === v.id} className="cb-pv-chip" data-testid="preview-voice" data-voice={v.id} onClick={() => setVoice(v.id)}>
            {v.name}{v.accent ? <small> · {accentWord(v.accent, t)}</small> : null}
          </button>
        ))}
      </span>
      <button type="button" className="cb-script-btn" data-testid="preview-read-rest" disabled={Boolean(busy) || !todo.length} onClick={() => void read(todo)}>
        {busy || (todo.length === timeline.speakable ? t("Read it all") : todo.length ? t("Read the rest ({count})", { count: String(todo.length) }) : t("Every line is read"))}
      </button>
      {error && <p className="cb-pv-error" role="alert">{error}</p>}
    </div>
  );
}

/** The studied reel's timeline, above the plan's on the same time scale: its shots, words, hook, and matching beats. */
function ReelAbove({ found, scale }: { found: NonNullable<ReturnType<typeof comparisonFor>>; scale: number }) {
  const t = useT();
  const { comparison, reel, item } = found;
  const [thumbs, setThumbs] = useState<Array<{ time: number; data: string }>>([]);
  useEffect(() => {
    let live = true;
    const code = item.source?.code;
    if (!code) return;
    void import("../../../services/instagram/study").then(({ framesFor }) => framesFor(code, item.source?.cutTimes ?? [], reel.seconds)).then((frames) => { if (live) setThumbs(frames); }, () => undefined);
    return () => { live = false; };
  }, [item.source?.code, item.source?.cutTimes, reel.seconds]);
  const pos = (seconds: number) => `${(Math.min(seconds, scale) / scale) * 100}%`;
  const near = (start: number, end: number) => thumbs.find((f) => f.time >= start && f.time < end);
  const words = (start: number, end: number) => reel.pieces.filter((p) => p.start < end && p.end > start).map((p) => p.text).join(" ");
  return (
    <div className="cb-pv-reel" data-testid="preview-reel" data-reel-id={reel.id}>
      <p className="cb-pv-numbers" data-testid="preview-pacing-numbers">
        <b>{reel.name}</b>{" · "}
        {t("theirs cuts every {theirs} s, yours every {yours} s; their payoff lands at {theirPayoff}, yours at {yourPayoff}", {
          theirs: String(comparison.theirs.cutEvery), yours: String(comparison.yours.cutEvery), theirPayoff: clockTime(comparison.theirs.payoffAt), yourPayoff: clockTime(comparison.yours.payoffAt),
        })}
      </p>
      <div className="cb-pv-row" data-roll="reel">
        <span className="cb-pv-rowname">{t("Theirs")}</span>
        <div className="cb-pv-track cb-pv-track-reel">
          {comparison.theirs.beats.map((beat, i) => {
            const frame = near(beat.start, beat.end);
            return (
              <span key={i} className="cb-pv-beat" data-testid="preview-reel-beat" data-kind={beat.kind || undefined} style={{ left: pos(beat.start), width: `calc(${pos(beat.end - beat.start)} - 2px)` }} title={words(beat.start, beat.end)}>
                {frame && <img alt="" src={`data:image/jpeg;base64,${frame.data}`} />}
                {beat.kind === "hook" && <small>{t("Hook")}</small>}
                {beat.kind === "payoff" && <small>{t("Payoff")}</small>}
              </span>
            );
          })}
        </div>
      </div>
      <svg className="cb-pv-links" data-testid="preview-pacing-links" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden>
        {comparison.links.map((link, i) => (
          <line key={i} data-kind={link.kind} x1={(Math.min(link.theirs, scale) / scale) * 100} y1={0} x2={(Math.min(link.yours, scale) / scale) * 100} y2={20} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    </div>
  );
}

/** "Match its pacing": proposals, each accepted or declined by the person. Claude writes them when connected. */
function MatchPacing({ reelId }: { reelId: string }) {
  const t = useT();
  const pacing = useVideoPlan()?.pacing;
  const running = usePanel((s) => Boolean(s.running()));
  const [error, setError] = useState("");
  const mine = pacing?.reelId === reelId ? pacing : undefined;
  const ask = () => {
    setError("");
    if (agentReady() && !running) {
      usePanel.getState().send(`Match the pacing of the studied reel ${reelId}: call compare_pacing with reelId ${reelId}, then call it again with 2 or 3 proposals that take its structure (where it cuts, when its hook ends, when its payoff lands), each with the numbers it is based on. Never use its words. Don't change the plan yourself: I'll accept the ones I want.`);
      return;
    }
    void proposePacing(reelId).then((made) => { if (!made.ok) setError(made.error); else if (!made.proposals.length) setError(t("Your pacing is already close to theirs.")); });
  };
  return (
    <div className="cb-pv-match" data-testid="preview-match">
      <button type="button" className="cb-script-btn" data-testid="preview-match-pacing" disabled={running} onClick={ask}>{t("Match its pacing")}</button>
      {error && <p className="cb-s2-muted" role="status">{error}</p>}
      {mine && mine.proposals.length > 0 && (
        <ol className="cb-pv-proposals" data-testid="preview-proposals">
          {mine.proposals.map((p) => (
            <li key={p.id} data-testid="preview-proposal" data-status={p.status} data-proposal-id={p.id}>
              <span><b>{p.title}</b><small>{p.why}</small></span>
              {p.status === "open" ? (
                <span className="cb-pv-row-buttons">
                  <button type="button" className="cb-script-btn" data-testid="preview-accept" onClick={() => void acceptProposal(p.id).then((r) => { if (!r.ok && r.error) setError(r.error); })}>{t("Accept")}</button>
                  <button type="button" className="cb-script-btn" data-testid="preview-decline" onClick={() => void declineProposal(p.id)}>{t("No thanks")}</button>
                </span>
              ) : (
                <small className="cb-s2-muted">{p.status === "accepted" ? t("Accepted") : t("Declined")}</small>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Pick a studied reel to compare, when there is more than one. */
function ReelPicker() {
  const t = useT();
  const items = useInspirationStore((s) => s.items);
  const reelId = useCompare((s) => s.reelId);
  const reels = useMemo(() => comparableReels(items), [items]);
  if (!reels.length) return null;
  return (
    <label className="cb-pv-check">
      {t("Compare with")}
      <select data-testid="preview-compare-reel" value={reelId ?? ""} onChange={(event) => (event.target.value ? openCompare(event.target.value) : useCompare.getState().set(null))}>
        <option value="">{t("No reel")}</option>
        {reels.map((r) => <option key={r.id} value={r.id}>{r.source?.handle ? `@${r.source.handle} · ${r.name}` : r.name}</option>)}
      </select>
    </label>
  );
}

export function PreviewPane({ onExportDraft, onCompare }: { onExportDraft?: () => Promise<{ name: string } | null>; onCompare?: () => void }) {
  const t = useT();
  const timeline = usePlaceholderTimeline();
  const state = useVideoPlan();
  const player = usePlayer(timeline);
  const reading = usePreviewUi((s) => s.reading);
  const setReading = usePreviewUi((s) => s.setReading);
  const reelId = useCompare((s) => s.reelId);
  const reels = useInspirationStore((s) => s.items);
  const compared = useMemo(() => (reelId ? comparisonFor(reelId) : null), [reelId, timeline, reels]);
  const scale = compared ? Math.max(timeline.seconds, compared.comparison.theirs.seconds) : undefined;
  const [draft, setDraft] = useState<{ busy: boolean; name?: string }>({ busy: false });
  const voiceOver = Boolean(state?.voiceOver);
  const usable = radioIsVoiceOver({ ...state, voiceOver: true }, state?.plan);
  if (!timeline.cards.length) return <p className="cb-s2-muted" data-testid="preview-empty">{t("Write a line to see it here.")}</p>;
  return (
    <section className="cb-pv" data-testid="preview-pane" aria-label={t("See it as a video")}>
      <div className="cb-pv-stage">
        <Screen timeline={timeline} time={player.time} />
        <div className="cb-pv-side">
          <span className="cb-pv-time" data-testid="preview-time">{clock(player.time)} / {clock(timeline.seconds)}</span>
          <span className="cb-s2-muted" data-testid="preview-length" data-seconds={timeline.seconds} data-spoken={timeline.spoken}>
            {timeline.spoken
              ? t("about {length} · {done} of {count} lines read", { length: lengthWords(timeline.seconds), done: String(timeline.spoken), count: String(timeline.speakable) })
              : t("about {length}, estimated", { length: lengthWords(timeline.seconds) })}
          </span>
          <button type="button" className="cb-script-btn cb-main" data-solid data-testid="preview-play" aria-pressed={player.playing} onClick={player.toggle}>
            {player.playing ? <><Pause aria-hidden /> {t("Pause")}</> : <><Play aria-hidden /> {t("Play")}</>}
          </button>
          {!reading && LineRecorder.supported() && (
            <button type="button" className="cb-script-btn" data-testid="preview-read-it-out" onClick={() => setReading(true)}><Mic aria-hidden /> {t("Read it out")}</button>
          )}
          <HaveItRead timeline={timeline} />
          {usable && (
            <label className="cb-pv-check">
              <input type="checkbox" data-testid="preview-voice-over" checked={voiceOver} onChange={(event) => void setVoiceOver(event.target.checked)} />
              {t("Use this as voice-over")}
            </label>
          )}
          {onExportDraft && (
            <button type="button" className="cb-script-btn" data-testid="preview-export-draft" disabled={draft.busy} onClick={() => {
              setDraft({ busy: true });
              void onExportDraft().then((result) => setDraft({ busy: false, name: result?.name }));
            }}>{draft.busy ? t("Making the draft…") : t("Export a draft")}</button>
          )}
          {draft.name && <span className="cb-s2-muted" data-testid="preview-draft-done" role="status">{t("Saved {name}", { name: draft.name })}</span>}
          {onCompare && !reelId && comparableReels(reels).length > 0 && <button type="button" className="cb-script-btn" data-testid="preview-compare" onClick={onCompare}>{t("Compare with a reel")}</button>}
          {reelId && <ReelPicker />}
        </div>
      </div>
      {reading && <ReadItOut timeline={timeline} onClose={() => setReading(false)} />}
      {compared && <ReelAbove found={compared} scale={scale!} />}
      <Strip timeline={timeline} time={player.time} onSeek={player.seek} scale={scale} />
      {compared && <MatchPacing reelId={compared.comparison.reelId} />}
      <p className="cb-s2-muted cb-pv-hint">{t("Drag a card, or press Alt and an arrow key, to move its line in the script.")}</p>
    </section>
  );
}
