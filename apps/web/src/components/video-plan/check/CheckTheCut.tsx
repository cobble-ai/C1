/**
 * Check the cut (prompt 25): one large panel over the editor's right side, so the viewer and the timeline stay in
 * sight. Four lenses in a row, each with a count of what is still open: the plan (prompt 11's check), a studied reel,
 * a first-time viewer, and the sound. Advice only: nothing here stops an export. Opened from the top bar, the Plan
 * tab, a marker, the export dialog or an agent with the window event "cobble:plan-check".
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, Download, X } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { CLOSENESS, momentText, REVIEW_LENSES, SOUND_TARGET, type Closeness, type Project, type ReviewLens } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { useUIStore } from "../../../stores/ui-store";
import { useVersions } from "../../../stores/versions-store";
import { useInspirationStore } from "../../../stores/inspiration-store";
import { bridgeBehind } from "../../../agent-bridge/agent-panel";
import { startPlanCheck, usePlanCheck } from "../../../video-plan/plan-check-store";
import { usePlanCheckOpen } from "../../../video-plan/plan-check-actions";
import { comparableReels, reelPacingInput } from "../../../video-plan/pacing";
import { contentSeconds } from "../../../cut-review/sound";
import { compareNow, isStale, NO_REEL, openOf, openReview, pickReel, reviewRunning, runReview, RUN_ORDER, setCloseness, stopReview, useReview, type LensState } from "../../../cut-review/review-store";
import { canvasesNow, createCanvas, openCanvas } from "../../../video-plan/canvas/canvas-store";
import { RestartLine } from "../../editor/AgentPanel";
import { ReelAbove } from "../script/ReelAbove";
import { errorText } from "../cut/cut-words";
import { useBeside } from "./BesideLast";
import { FindingCard } from "./FindingCard";
import { lensName, stepText } from "./finding-words";
import { PlanLens } from "./PlanLens";
import type { T } from "./check-words";
import "./check.css";

/** The chat's working line: what is happening and for how long. It turns once per step, never in a loop. */
const Working: React.FC<{ lens: LensState; turn: number }> = ({ lens, turn }) => {
  const t = useT();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <p className="cb-work" role="status" data-testid="review-working">
      <span className="cb-work-mark" data-live style={{ transform: `rotate(${turn * 90}deg)` }} aria-hidden />
      <span className="cb-work-label">{stepText(t, lens.step)}</span>
      <span className="cb-work-time">{Math.max(0, Math.round((now - (lens.startedAt ?? now)) / 1000))}s</span>
    </p>
  );
};

const STEPS = ["plan", "mix", "voice", "music", "peaks", "compare", "frames", "watching", "comparing"];

const closenessName = (t: T, value: Closeness) => ({ loose: t("Loose"), close: t("Close"), beat: t("Beat for beat") })[value];

/** "Theirs" and "Yours" side by side, the same numbers whatever "How close?" says. */
const Compared: React.FC = () => {
  const t = useT();
  const made = useReview((s) => s.comparison);
  const closeness = useReview((s) => s.closeness);
  const items = useInspirationStore((s) => s.items);
  const reels = useMemo(() => comparableReels(items), [items]);
  const item = made && items.find((entry) => entry.id === made.reelId);
  const found = useMemo(() => (made && item ? { comparison: made.comparison.timelines, reel: reelPacingInput(item), item } : null), [made, item]);
  if (!made || !found) return null;
  const { theirs, yours } = made.comparison;
  const scale = Math.max(theirs.seconds, yours.seconds, 1);
  const secs = (value: number | null) => (value === null ? "–" : `${value} s`);
  const place = (value: string | null) => (value === "top" ? t("top") : value === "middle" ? t("middle") : value === "bottom" ? t("bottom") : "–");
  const rows: Array<[string, string, string]> = [
    [t("Hook ends"), secs(theirs.hook), secs(yours.hook)],
    [t("First cut"), secs(theirs.firstCut), secs(yours.firstCut)],
    [t("Average shot"), secs(theirs.shot), secs(yours.shot)],
    [t("Words a second"), String(theirs.wordsPerSecond ?? "–"), String(yours.wordsPerSecond ?? "–")],
    [t("Payoff lands"), theirs.payoffAt === null ? "–" : momentText(theirs.payoffAt), yours.payoffAt === null ? "–" : momentText(yours.payoffAt)],
    [t("B-roll"), theirs.broll === null ? "–" : `${Math.round(theirs.broll * 100)}%`, yours.broll === null ? "–" : `${Math.round(yours.broll * 100)}%`],
    [t("Caption words at once"), String(theirs.captionWords ?? "–"), String(yours.captionWords ?? "–")],
    [t("Captions sit"), place(theirs.captionPlace), place(yours.captionPlace)],
    [t("Length"), momentText(theirs.seconds), momentText(yours.seconds)],
  ];
  const at = (seconds: number) => `${(Math.min(seconds, scale) / scale) * 100}%`;
  return (
    <section className="cb-compared" data-testid="review-comparison">
      {reels.length > 1 && (
        <label className="cb-compared-pick">{t("Compare with")}
          <select data-testid="review-reel" value={made.reelId} onChange={(event) => pickReel(event.target.value)}>
            {reels.map((reel) => <option key={reel.id} value={reel.id}>{reelPacingInput(reel).name}</option>)}
          </select>
        </label>
      )}
      <ReelAbove found={found} scale={scale} />
      <div className="cb-pv-row">
        <span className="cb-pv-rowname">{t("Yours")}</span>
        <div className="cb-pv-track cb-pv-track-reel">
          {made.comparison.timelines.yours.beats.map((beat, i) => (
            <span key={i} className="cb-pv-beat" data-testid="review-cut-beat" data-kind={beat.kind || undefined} style={{ left: at(beat.start), width: `calc(${at(beat.end - beat.start)} - 2px)` }}>
              {beat.kind === "hook" && <small>{t("Hook")}</small>}
              {beat.kind === "payoff" && <small>{t("Payoff")}</small>}
            </span>
          ))}
        </div>
      </div>
      <div role="radiogroup" aria-label={t("How close?")} className="cb-compared-close">
        <span>{t("How close?")}</span>
        {CLOSENESS.map((value) => (
          <button key={value} type="button" role="radio" aria-checked={closeness === value} className="cb-pv-chip" data-testid={`closeness-${value}`} onClick={() => setCloseness(value)}>{closenessName(t, value)}</button>
        ))}
      </div>
      <details className="cb-check-matching" data-testid="review-numbers">
        <summary>{t("The numbers")}</summary>
        <table className="cb-numbers">
          <thead><tr><th /><th scope="col">{t("Theirs")}</th><th scope="col">{t("Yours")}</th></tr></thead>
          <tbody>{rows.map(([name, a, b]) => <tr key={name}><th scope="row">{name}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
        </table>
      </details>
    </section>
  );
};

const Heard: React.FC = () => {
  const t = useT();
  const sound = useReview((s) => s.sound);
  if (!sound) return null;
  const music = sound.music.length ? Math.min(...sound.music.map((place) => place.voiceOver)) : null;
  const rows: Array<[string, string, string]> = [
    [t("Overall loudness"), sound.lufs === null ? "–" : `${sound.lufs} LUFS`, t("{target} LUFS, plus or minus {tolerance}", { target: SOUND_TARGET.lufs, tolerance: SOUND_TARGET.tolerance })],
    [t("Loudest peak"), sound.truePeak === null ? "–" : `${sound.truePeak} dBTP`, t("under {target} dBTP", { target: SOUND_TARGET.truePeak })],
    [t("Voice over the music"), music === null ? t("no music") : `${music} dB`, t("{target} dB or more", { target: SOUND_TARGET.musicUnder })],
    [t("Silences"), String(sound.silences.length), t("none over {target} s", { target: SOUND_TARGET.silence })],
    [t("Noise under the voice"), sound.noise === null ? "–" : `${sound.noise.under} dB`, t("{target} dB or more", { target: SOUND_TARGET.noiseUnder })],
  ];
  const loud = sound.lufs === null ? t("The video is silent.") : Math.abs(sound.lufs - SOUND_TARGET.lufs) <= SOUND_TARGET.tolerance ? t("As loud as it should be.")
    : sound.lufs < SOUND_TARGET.lufs ? t("Quieter than it should be.") : t("Louder than it should be.");
  return (
    <section data-testid="review-sound">
      <p className="cb-lens-line" data-testid="review-loudness" data-lufs={sound.lufs ?? undefined}>{loud}</p>
      <details className="cb-check-matching">
        <summary>{t("The numbers")}</summary>
        <table className="cb-numbers">
          <thead><tr><th /><th scope="col">{t("Yours")}</th><th scope="col">{t("Aim for")}</th></tr></thead>
          <tbody>{rows.map(([name, value, aim]) => <tr key={name}><th scope="row">{name}</th><td>{value}</td><td>{aim}</td></tr>)}</tbody>
        </table>
      </details>
    </section>
  );
};

const Watched: React.FC = () => {
  const t = useT();
  const seen = useReview((s) => s.watch);
  return (
    <section className="cb-watched" data-testid="review-watch">
      <h3>{t("Claude's first watch")}</h3>
      <p className="cb-check-info">{t("One read by someone who has never heard of your plan. It is not a prediction.")}</p>
      {seen && (
        <dl>
          {seen.meant && <><dt>{t("You meant")}</dt><dd data-testid="review-meant">{seen.meant}</dd></>}
          <dt>{t("What they got")}</dt><dd data-testid="review-about">{seen.watch.about}</dd>
          {seen.watch.opening.why && <><dt>{t("First 3 seconds")}</dt><dd>{seen.watch.opening.keep ? t("Kept watching.") : t("Would scroll on.")} {seen.watch.opening.why}</dd></>}
          {seen.watch.payoff.why && <><dt>{t("The ending")}</dt><dd>{seen.watch.payoff.paid ? t("It pays off.") : t("It doesn't pay off.")} {seen.watch.payoff.why}</dd></>}
        </dl>
      )}
    </section>
  );
};

/** One of the three new lenses: what it read, then what it found. */
const Lens: React.FC<{ lens: Exclude<ReviewLens, "plan">; project: Project; busy: boolean }> = ({ lens, project, busy }) => {
  const t = useT();
  const state = useReview();
  const own = state.lenses[lens];
  const items = useInspirationStore((s) => s.items);
  const noReel = lens === "inspiration" && comparableReels(items).length === 0;
  useEffect(() => { if (lens === "inspiration" && own.status === "done" && !state.comparison) compareNow(); }, [lens, own.status, state.comparison]);
  const shown = own.findings.filter((finding) => !(finding.id in state.ignored));
  const ignored = own.findings.filter((finding) => finding.id in state.ignored);
  if (noReel) {
    return (
      <div className="cb-lens-empty" data-testid="review-no-reel">
        <p>{t("Study a reel you like, and Cobble compares your cut with how it is built.")}</p>
        <button type="button" className="cb-btn" data-testid="review-study" onClick={() => window.dispatchEvent(new Event("cobble:inspiration"))}>{t("Study a reel")}</button>
      </div>
    );
  }
  const running = own.status === "running";
  return (
    <>
      {lens === "inspiration" && <Compared />}
      {lens === "sound" && <Heard />}
      {lens === "viewer" && <Watched />}
      {running && <Working lens={own} turn={STEPS.indexOf(own.step ?? "plan")} />}
      {own.status === "error" && own.error !== NO_REEL && (lens === "viewer" && bridgeBehind() ? <RestartLine /> : <p className="cb-lens-error" role="alert" data-testid="review-error"><CircleAlert aria-hidden /> {errorText(t, own.error ?? "")}</p>)}
      {own.status === "idle" && (
        <p className="cb-check-note" data-testid="review-idle">
          {lens === "sound" ? t("Measures how loud it is, crackles, jumps between clips, the music and the silences.")
            : lens === "inspiration" ? t("Puts your cut beside the reel you studied: hook, cuts, pace and payoff.")
              : t("Claude watches the cut knowing nothing about your plan, and says what it took from it.")}
        </p>
      )}
      {!running && isStale(own, lens, project) && <p className="cb-check-note" data-testid="review-stale">{t("The cut changed since this check. Run it again to see what is fixed.")}</p>}
      {!running && own.status === "done" && own.counts && <p className="cb-lens-line" data-testid="review-counts">{t("{fixed} fixed, {left} left", { fixed: own.counts.fixed, left: openOf(lens, state).length })}</p>}
      {own.status !== "idle" && shown.map((finding) => <FindingCard key={finding.id} finding={finding} />)}
      {own.status === "done" && !running && shown.length === 0 && <p className="cb-check-note" data-testid="review-lens-clear">{t("Nothing found here.")}</p>}
      {ignored.length > 0 && (
        <details className="cb-check-matching" data-testid="review-ignored">
          <summary>{ignored.length === 1 ? t("1 ignored") : t("{count} ignored", { count: ignored.length })}</summary>
          {ignored.map((finding) => <FindingCard key={finding.id} finding={finding} ignored />)}
        </details>
      )}
      {(own.status === "done" || own.status === "error") && !running && (
        <button type="button" className="cb-btn cb-lens-again" data-testid="review-again" disabled={busy} onClick={() => void runReview([lens])}>{t("Run it again")}</button>
      )}
      {own.status === "idle" && <button type="button" className="cb-btn cb-lens-again" data-testid="review-run-one" disabled={busy} onClick={() => void runReview([lens])}>{t("Run this one")}</button>}
    </>
  );
};

/** One Review view per video: it always shows the last check, so a second one would only repeat it. */
function openReviewPage(): void {
  const made = canvasesNow().find((canvas) => canvas.template === "review");
  if (made) openCanvas(made.id);
  else createCanvas({ template: "review" });
}

let lastLens: ReviewLens | null = null;

export const CheckTheCut: React.FC<{ onClose: () => void; asked: { lens?: ReviewLens; n: number } }> = ({ onClose, asked }) => {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const versionId = useVersions((s) => s.set.currentId);
  const state = useReview();
  const planItems = usePlanCheck((s) => (s.projectId === project.id ? s.items : EMPTY));
  const reels = useInspirationStore((s) => s.items);
  const hasPlan = !!project.videoPlan;
  const [lens, setLensNow] = useState<ReviewLens>(() => (lastLens = asked.lens ?? lastLens ?? (hasPlan ? "plan" : "sound")));
  const choose = (next: ReviewLens) => { lastLens = next; setLensNow(next); };
  useEffect(() => { if (asked.lens) choose(asked.lens); }, [asked]);
  useEffect(() => startPlanCheck(), []);
  useEffect(() => { openReview(); }, [project.id, versionId]);
  const panel = useRef<HTMLElement>(null);
  // Set up once: focus the panel, close on Esc (the clip picker takes its own Esc first), give the focus back on close.
  const picking = useRef(false);
  const onPicking = useCallback((open: boolean) => { picking.current = open; }, []);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !picking.current) {
        event.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const empty = !(contentSeconds(project) > 0);
  const running = reviewRunning(state);
  const counts = Object.fromEntries(REVIEW_LENSES.map((item) => [item, openOf(item, state, planItems).length])) as Record<ReviewLens, number>;
  // A lens with nothing to look at (no plan, no studied reel) does not stand in the way of "nothing left".
  const needed = REVIEW_LENSES.filter((item) => (item === "plan" ? hasPlan : item === "inspiration" ? comparableReels(reels).length > 0 : true));
  const ran = REVIEW_LENSES.filter((item) => state.lenses[item].status === "done");
  const clear = !running && !empty && needed.every((item) => item === "plan" || ran.includes(item)) && REVIEW_LENSES.every((item) => counts[item] === 0) && ran.every((item) => item === "plan" || !isStale(state.lenses[item], item, project));
  // After a run of all four, the panel moves to the first lens with something open when this one has nothing.
  const runAll = async () => {
    await runReview(RUN_ORDER);
    const now = useReview.getState();
    const open = (item: ReviewLens) => openOf(item, now, usePlanCheck.getState().items).length > 0;
    const next = REVIEW_LENSES.find(open);
    if (next && lastLens && !open(lastLens)) choose(next);
  };
  const again = ran.some((item) => item !== "plan");
  const fixed = REVIEW_LENSES.reduce((sum, item) => sum + (state.lenses[item].counts?.fixed ?? 0), 0);
  const left = REVIEW_LENSES.reduce((sum, item) => sum + counts[item], 0);
  const counted = REVIEW_LENSES.some((item) => state.lenses[item].counts);

  return createPortal(
    <aside ref={panel} tabIndex={-1} className="cb-check-panel" role="complementary" aria-labelledby="plan-check-title" data-testid="plan-check-panel" data-lens={lens}>
      <header className="cb-check-head">
        <div className="min-w-0 flex-1">
          <h2 id="plan-check-title">{t("Check the cut")}</h2>
          {counted && !running && <p className="cb-check-summary" data-testid="review-total">{t("{fixed} fixed, {left} left", { fixed, left })}</p>}
        </div>
        <button type="button" className="cb-check-close" aria-label={t("Close")} title={t("Close")} onClick={onClose}><X aria-hidden /></button>
      </header>
      <div className="cb-lenses" role="tablist" aria-label={t("What to check")}>
        {REVIEW_LENSES.map((item) => (
          <button key={item} type="button" role="tab" id={`lens-tab-${item}`} aria-selected={lens === item} aria-controls="lens-body" className="cb-lens-tab" data-testid={`lens-${item}`} data-status={state.lenses[item].status} data-open={counts[item]}
            tabIndex={lens === item ? 0 : -1} onClick={() => choose(item)}
            onKeyDown={(event) => {
              const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              if (!by) return;
              const next = REVIEW_LENSES[(REVIEW_LENSES.indexOf(item) + by + REVIEW_LENSES.length) % REVIEW_LENSES.length];
              choose(next);
              document.getElementById(`lens-tab-${next}`)?.focus();
            }}>
            {lensName(t, item)}
            {state.lenses[item].status === "running" ? <span className="cb-work-mark" data-live aria-label={t("Running")} /> : counts[item] > 0 && <span className="cb-plan-count" aria-label={t("{count} open", { count: String(counts[item]) })}>{counts[item]}</span>}
          </button>
        ))}
      </div>
      <div className="cb-check-body" role="tabpanel" id="lens-body" aria-labelledby={`lens-tab-${lens}`}>
        {clear && <p className="cb-lens-clear" data-testid="review-clear">{t("Nothing left to fix. Ready to export.")}</p>}
        {empty ? <p className="cb-check-note">{t("There is no cut to check yet. Put a clip on the timeline first.")}</p>
          : lens === "plan" ? <PlanLens onPicking={onPicking} /> : <Lens lens={lens} project={project} busy={running || !!state.fixing} />}
      </div>
      {!empty && (
        <footer className="cb-check-foot">
          {running ? <button type="button" className="cb-btn" data-testid="review-stop" onClick={stopReview}>{t("Stop")}</button>
            : clear ? (
              <button type="button" className="cb-btn cb-check-main" data-testid="review-export" onClick={() => { onClose(); useUIStore.getState().openModal("export"); }}><Download aria-hidden /> {t("Export")}</button>
            ) : (
              <button type="button" className="cb-btn cb-check-main" data-testid="review-run-all" disabled={!!state.fixing} onClick={() => void runAll()}>{again ? t("Run it all again") : t("Run all four")}</button>
            )}
          {!running && <button type="button" className="cb-btn" data-quiet data-testid="review-beside" onClick={() => useBeside.getState().show()}>{t("Beside your last video")}</button>}
          {again && !running && <button type="button" className="cb-btn" data-quiet data-testid="review-print" onClick={() => { openReviewPage(); window.location.hash = `#/project/${encodeURIComponent(project.id)}/script`; }}>{t("Print or send this list")}</button>}
        </footer>
      )}
    </aside>,
    document.body,
  );
};

const EMPTY: ReturnType<typeof usePlanCheck.getState>["items"] = [];

/** Opens the panel on "cobble:plan-check"; closes it when the project changes. */
export const CheckTheCutHost: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<{ lens?: ReviewLens; n: number }>({ n: 0 });
  const projectId = useProjectStore((s) => s.project.id);
  const versionId = useVersions((s) => s.set.currentId);
  useEffect(() => setOpen(false), [projectId]);
  // The review of the cut on screen, so its markers show on the timeline before the panel is opened.
  useEffect(() => { openReview(); }, [projectId, versionId]);
  useEffect(() => {
    const show = (event: Event) => {
      const lens = (event as CustomEvent<{ lens?: ReviewLens } | null>).detail?.lens;
      setAsked((now) => ({ n: now.n + 1, ...(lens ? { lens } : {}) }));
      setOpen(true);
    };
    window.addEventListener("cobble:plan-check", show);
    return () => window.removeEventListener("cobble:plan-check", show);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    usePlanCheckOpen.setState({ open });
    return () => usePlanCheckOpen.setState({ open: false });
  }, [open]);
  return open ? <CheckTheCut onClose={close} asked={asked} /> : null;
};
