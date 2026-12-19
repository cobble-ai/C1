/**
 * The first run, once per browser: Welcome, About you, Connect Claude Code and Show Cobble your style. At most four
 * short screens; each can be skipped and saves as the person goes, so a reload comes back to the same screen. It ends
 * on Home. A returning person never sees it again (profile.firstRunDone); Settings > Run setup again shows it.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@openreel/i18n/react";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { usePanel } from "../../agent-bridge/agent-panel";
import { agentReachable, skipSetup } from "../../services/first-run";
import { CADENCES, CADENCE_LABEL, FIRST_RUN_STEPS, MAKING, MAKING_LABEL, useProfileStore, type FirstRunStep } from "../../stores/profile-store";
import { useStyleStore } from "../../stores/style-store";
import { SetupSteps } from "../setup/SetupScreen";
import "./journey.css";

const STEP_NAME: Record<FirstRunStep, string> = { welcome: "Welcome", about: "About you", connect: "Connect Claude Code", style: "Your style" };

function Top({ step, onSkipAll }: { step: FirstRunStep; onSkipAll: () => void }) {
  const t = useT();
  const index = FIRST_RUN_STEPS.indexOf(step);
  return (
    <div className="cb-fr-top">
      <span data-testid="first-run-count">{t("{n} of {total}", { n: index + 1, total: FIRST_RUN_STEPS.length })} · {t(STEP_NAME[step])}</span>
      {step !== "welcome" && <button type="button" className="cb-fr-link" data-testid="first-run-skip-all" onClick={onSkipAll}>{t("Skip setup")}</button>}
    </div>
  );
}

function Welcome({ onNext }: { onNext: () => void }) {
  const t = useT();
  return (
    <>
      <img className="cb-fr-logo" src="/favicon.svg" alt={t("Cobble")} width={56} height={56} />
      <h1>Cobble</h1>
      <p className="cb-fr-lead">{t("Plan your video, film it, and Cobble cuts it to your plan.")}</p>
      <p className="cb-fr-quiet">{t("Your footage stays on your computer.")}</p>
      <div className="cb-fr-actions">
        <button type="button" className="cb-btn cb-main" data-primary data-testid="first-run-start" autoFocus onClick={onNext}>{t("Start")}</button>
      </div>
    </>
  );
}

function About({ onNext }: { onNext: () => void }) {
  const t = useT();
  const name = useProfileStore((s) => s.name);
  const makes = useProfileStore((s) => s.makes);
  const cadence = useProfileStore((s) => s.cadence);
  const store = useProfileStore.getState();
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const filled = Boolean(name.trim() || makes.length || cadence);
  return (
    <>
      <h1>{t("About you")}</h1>
      <p>{t("So the script help sounds like you. All optional.")}</p>
      <h2><label htmlFor="fr-name">{t("What should we call you?")}</label></h2>
      <input id="fr-name" className="cb-fr-input" data-testid="first-run-name" autoComplete="given-name" value={draft} maxLength={60} onChange={(event) => { setDraft(event.target.value); store.setName(event.target.value); }} />
      <h2 id="fr-makes">{t("What do you make?")}</h2>
      <ul className="cb-chips" aria-labelledby="fr-makes">
        {MAKING.map((making) => (
          <li key={making}><button type="button" className="cb-chip-pick" data-testid={`first-run-make-${making}`} aria-pressed={makes.includes(making)} onClick={() => store.toggleMaking(making)}>{t(MAKING_LABEL[making])}</button></li>
        ))}
      </ul>
      <h2 id="fr-cadence">{t("How often do you post?")}</h2>
      <div className="cb-chips" role="radiogroup" aria-labelledby="fr-cadence">
        {CADENCES.map((value) => (
          <button key={value} type="button" role="radio" className="cb-chip-pick" data-testid={`first-run-cadence-${value}`} aria-checked={cadence === value} onClick={() => store.setCadence(cadence === value ? null : value)}>{t(CADENCE_LABEL[value])}</button>
        ))}
      </div>
      <div className="cb-fr-actions">
        <button type="button" className="cb-btn cb-main" data-primary data-testid="first-run-next" onClick={onNext}>{t("Next")}</button>
        {!filled && <button type="button" className="cb-fr-link" data-testid="first-run-skip" onClick={onNext}>{t("Skip")}</button>}
      </div>
    </>
  );
}

function Connect({ onNext, onLater }: { onNext: () => void; onLater: () => void }) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);
  const ready = agentReachable({ status: bridge.status, agents: bridge.agents, skills: bridge.skills, cli });
  return (
    <>
      <h1>{t("Connect Claude Code")}</h1>
      <p>{t("Cobble uses your own Claude to help write scripts and edit by chat.")}</p>
      <div className="cb-fr-setup" data-testid="first-run-setup"><SetupSteps /></div>
      <div className="cb-fr-actions">
        {ready && <button type="button" className="cb-btn cb-main" data-primary data-testid="first-run-next" onClick={onNext}>{t("Next")}</button>}
        <button type="button" className={ready ? "cb-fr-link" : "cb-btn"} data-testid="first-run-later" onClick={ready ? onNext : onLater}>{ready ? t("Skip") : t("Do this later")}</button>
      </div>
    </>
  );
}

function Style({ onDone, laterNote }: { onDone: () => void; laterNote: boolean }) {
  const t = useT();
  const picker = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [over, setOver] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState("");
  const [found, setFound] = useState(false);
  useEffect(() => () => abort.current?.abort(), []);
  const take = (list: File[]) => {
    const videos = list.filter((file) => file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)).slice(0, 3);
    if (videos.length) { setFiles(videos); setMessage(""); }
    else if (list.length) setMessage(t("Those are not videos. Choose one to three video files."));
  };
  const find = async () => {
    abort.current = new AbortController();
    setMessage("");
    try {
      const { analyseVideos } = await import("../../services/style/style-analysis");
      const analysis = await analyseVideos(files, { signal: abort.current.signal, onProgress: (p) => setProgress(t("Video {video} of {videos}: {percent}%", { video: p.video, videos: p.videos, percent: Math.round(p.fraction * 100) })) });
      const made = useStyleStore.getState().create("My style", analysis.values, analysis.basis, analysis.sources);
      useStyleStore.getState().setActive(made.id);
      setFound(true);
      setMessage(t("Found your style in {count} of your videos. You can check it any time in Your style.", { count: analysis.sources.length }));
    } catch (error) {
      setMessage(error instanceof Error && error.name === "AbortError" ? t("Stopped.") : t("That did not work: {reason}. Skip this for now; you can do it later in Your style.", { reason: error instanceof Error ? error.message : t("unknown error") }));
    } finally {
      setProgress("");
    }
  };
  return (
    <>
      {laterNote && <p className="cb-fr-note" data-testid="first-run-later-note" role="status">{t("Scripting help needs Claude Code. Everything else works without it: you can connect it any time from Home.")}</p>}
      <h1>{t("Show Cobble your style")}</h1>
      <p>{t("Drop 1–3 videos you're proud of. Cobble works out how you cut them, and your first cut follows it. Nothing leaves your computer.")}</p>
      <div
        className="cb-start-card"
        style={{ marginTop: 20, minHeight: 120, alignItems: "center", justifyContent: "center", textAlign: "center" }}
        data-testid="first-run-style-drop"
        data-over={over || undefined}
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); take([...event.dataTransfer.files]); }}
      >
        <p>{files.length ? files.map((file) => file.name).join(", ") : t("Drop videos here")}</p>
        <button type="button" className="cb-btn" disabled={Boolean(progress)} onClick={() => picker.current?.click()}>{t("Choose videos")}</button>
        <input ref={picker} data-testid="first-run-style-files" type="file" accept="video/*" multiple hidden onChange={(event) => { take([...(event.target.files ?? [])]); event.target.value = ""; }} />
      </div>
      {progress && <p role="status" data-testid="first-run-style-progress" style={{ marginTop: 12 }}>{progress} <button type="button" className="cb-fr-link" onClick={() => abort.current?.abort()}>{t("Stop")}</button></p>}
      {message && <p role="status" data-testid="first-run-style-message" style={{ marginTop: 12, color: "var(--fg)" }}>{message}</p>}
      <div className="cb-fr-actions">
        {found ? (
          <button type="button" className="cb-btn cb-main" data-primary data-testid="first-run-done" onClick={onDone}>{t("Go to Home")}</button>
        ) : (
          <>
            <button type="button" className="cb-btn cb-main" data-primary data-testid="first-run-find-style" disabled={!files.length || Boolean(progress)} onClick={() => void find()}>{t("Find my style")}</button>
            <button type="button" className="cb-fr-link" data-testid="first-run-skip" onClick={onDone}>{t("Skip")}</button>
          </>
        )}
      </div>
    </>
  );
}

export function FirstRun({ onFinish }: { onFinish: () => void }) {
  const t = useT();
  const step = useProfileStore((s) => s.firstRunStep);
  const connectSkipped = useProfileStore((s) => s.connectSkipped);
  const [laterNote, setLaterNote] = useState(false);
  const go = (next: FirstRunStep) => useProfileStore.getState().setStep(next);
  const finish = () => {
    useProfileStore.getState().finishFirstRun();
    onFinish();
  };
  const later = () => {
    useProfileStore.getState().skipConnect();
    // The setup screen does not come back over Home for what was put off here.
    skipSetup(["agent", "skill"]);
    setLaterNote(true);
    go("style");
  };
  return (
    <div className="cb-fr" role="dialog" aria-modal="true" aria-label={t("Welcome to Cobble")} data-testid="first-run" data-step={step}>
      <div className="cb-fr-inner">
        <Top step={step} onSkipAll={finish} />
        {step === "welcome" && <Welcome onNext={() => go("about")} />}
        {step === "about" && <About onNext={() => go("connect")} />}
        {step === "connect" && <Connect onNext={() => go("style")} onLater={later} />}
        {step === "style" && <Style onDone={finish} laterNote={laterNote && connectSkipped} />}
      </div>
    </div>
  );
}
