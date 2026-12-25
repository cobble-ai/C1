/**
 * The first run, once per browser: Cobble says hello, asks three things one at a time, asks for Claude, and asks to see
 * how the person cuts. One question on the screen at once; each can be skipped and saves as the person goes, so a reload comes back to the same screen. It ends
 * on Home. A returning person never sees it again (profile.firstRunDone); Settings > Run setup again shows it.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@openreel/i18n/react";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { usePanel } from "../../agent-bridge/agent-panel";
import { agentReachable, skipSetup } from "../../services/first-run";
import { CADENCES, CADENCE_LABEL, MAKING, MAKING_LABEL, useProfileStore, type FirstRunStep } from "../../stores/profile-store";
import { useStyleStore } from "../../stores/style-store";
import { heard } from "../../services/cobble-state";
import { Cobble } from "../brand/Cobble";
import { SetupSteps } from "../setup/SetupScreen";
import "./journey.css";

/** Which of the first run's questions is showing, over all steps: a dot each, no numbers to read. */
const DOTS: Record<FirstRunStep, number> = { welcome: 0, about: 1, connect: 4, style: 5 };
const DOT_COUNT = 6;

function Top({ at, onSkipAll, first }: { at: number; onSkipAll: () => void; first: boolean }) {
  const t = useT();
  return (
    <div className="cb-fr-top">
      <span className="cb-fr-dots" role="img" data-testid="first-run-count" aria-label={t("{n} of {total}", { n: at + 1, total: DOT_COUNT })}>
        {Array.from({ length: DOT_COUNT }, (_, index) => <i key={index} data-on={index <= at || undefined} />)}
      </span>
      {!first && <button type="button" className="cb-fr-link" data-testid="first-run-skip-all" onClick={onSkipAll}>{t("Skip setup")}</button>}
    </div>
  );
}

function Welcome({ onNext }: { onNext: () => void }) {
  const t = useT();
  return (
    <>
      <h1>{t("Hi, I'm Cobble")}</h1>
      <p className="cb-fr-lead">{t("You film it. I cut it.")}</p>
      <div className="cb-fr-actions">
        <button type="button" className="cb-btn cb-main" data-primary data-testid="first-run-start" autoFocus onClick={onNext}>{t("Start")}</button>
      </div>
      <p className="cb-fr-quiet">{t("Your footage stays on this computer.")}</p>
    </>
  );
}

/** Three questions, one at a time. Each saves as it is answered, and each can be skipped. */
function About({ at, onAt, onNext }: { at: number; onAt: (at: number) => void; onNext: () => void }) {
  const t = useT();
  const name = useProfileStore((s) => s.name);
  const makes = useProfileStore((s) => s.makes);
  const cadence = useProfileStore((s) => s.cadence);
  const store = useProfileStore.getState();
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const next = () => (at < 2 ? onAt(at + 1) : onNext());
  const answered = at === 0 ? Boolean(name.trim()) : at === 1 ? makes.length > 0 : Boolean(cadence);
  return (
    <>
      {at === 0 && (
        <>
          <h1><label htmlFor="fr-name">{t("What should I call you?")}</label></h1>
          <input id="fr-name" className="cb-fr-input" data-testid="first-run-name" autoComplete="given-name" autoFocus value={draft} maxLength={60}
            onChange={(event) => { setDraft(event.target.value); store.setName(event.target.value); heard(event.target.value); }}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) next(); }} />
        </>
      )}
      {at === 1 && (
        <>
          <h1 id="fr-makes">{t("What do you make?")}</h1>
          <ul className="cb-chips" aria-labelledby="fr-makes">
            {MAKING.map((making) => (
              <li key={making}><button type="button" className="cb-chip-pick" data-testid={`first-run-make-${making}`} aria-pressed={makes.includes(making)} onClick={() => store.toggleMaking(making)}>{t(MAKING_LABEL[making])}</button></li>
            ))}
          </ul>
        </>
      )}
      {at === 2 && (
        <>
          <h1 id="fr-cadence">{t("How often do you post?")}</h1>
          <div className="cb-chips" role="radiogroup" aria-labelledby="fr-cadence">
            {CADENCES.map((value) => (
              <button key={value} type="button" role="radio" className="cb-chip-pick" data-testid={`first-run-cadence-${value}`} aria-checked={cadence === value} onClick={() => store.setCadence(cadence === value ? null : value)}>{t(CADENCE_LABEL[value])}</button>
            ))}
          </div>
        </>
      )}
      <div className="cb-fr-actions">
        {answered
          ? <button type="button" className="cb-btn cb-main" data-primary data-testid="first-run-next" onClick={next}>{t("Next")}</button>
          : <button type="button" className="cb-btn" data-testid="first-run-skip" onClick={next}>{t("Skip")}</button>}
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
      <h1>{ready ? t("I'm awake") : t("Wake me up")}</h1>
      <p>{ready ? t("Connected to your own Claude.") : t("I think with your own Claude.")}</p>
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
      setMessage(t("Got it. That's how I'll cut."));
    } catch (error) {
      setMessage(error instanceof Error && error.name === "AbortError" ? t("Stopped.") : t("That did not work: {reason}. Skip it for now; it's under Your style later.", { reason: error instanceof Error ? error.message : t("unknown error") }));
    } finally {
      setProgress("");
    }
  };
  return (
    <>
      {laterNote && <p className="cb-fr-note" data-testid="first-run-later-note" role="status">{t("I'll doze till you connect Claude, from Home. The editor works without me.")}</p>}
      <h1>{t("Show me how you cut")}</h1>
      <p>{t("Up to three videos you're proud of. They stay on this computer.")}</p>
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
            {files.length > 0 && <button type="button" className="cb-btn cb-main" data-primary data-testid="first-run-find-style" disabled={Boolean(progress)} onClick={() => void find()}>{t("Find my style")}</button>}
            <button type="button" className={files.length ? "cb-fr-link" : "cb-btn"} data-testid="first-run-skip" onClick={onDone}>{t("Skip")}</button>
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
  const [asked, setAsked] = useState(0);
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
        <Top at={DOTS[step] + (step === "about" ? asked : 0)} first={step === "welcome"} onSkipAll={finish} />
        {/* Cobble greets awake; from the Claude question on it shows the truth: asleep until Claude is connected. */}
        <Cobble size={step === "welcome" ? 160 : 84} place="first-run" className="cb-fr-cobble" here={step === "welcome" || step === "about" ? { awake: true } : undefined} />
        {step === "welcome" && <Welcome onNext={() => go("about")} />}
        {step === "about" && <About at={asked} onAt={setAsked} onNext={() => go("connect")} />}
        {step === "connect" && <Connect onNext={() => go("style")} onLater={later} />}
        {step === "style" && <Style onDone={finish} laterNote={laterNote && connectSkipped} />}
      </div>
    </div>
  );
}
