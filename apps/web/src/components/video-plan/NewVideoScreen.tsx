/**
 * New video: clips and plan together. Two sections side by side (stacked when narrow): the clips (required), each with
 * a thumbnail, its length, a kind tag and its transcription progress; and the plan (optional): paste one, use the
 * script already written, or none, in which case the next screen drafts one from the clips.
 *
 * The project is made when the first clip arrives (or when the agent is asked to tidy a paste), the same project a
 * drop on Home has always made. "Skip to editor" does what that drop did and nothing else. "Continue" saves the plan
 * and the kinds as one undo step and opens the plan view.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clipStates, transcribingProgress } from "../../video-plan/plan-matching";
import { FolderOpen } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { startAgentBridge } from "../../agent-bridge/client";
import { startAutoTranscribe } from "../../services/auto-transcribe";
import { finishedClips, forgetPlanTextForNewVideo, keepUnfinished, peekPlanTextForNewVideo, takeClipsForNewVideo, unfinishedVideo } from "../../services/new-video-handoff";
import { useRouter } from "../../hooks/use-router";
import { useProjectStore } from "../../stores/project-store";
import { useSourceTranscripts } from "../../stores/source-transcript-store";
import { useClipKinds } from "../../video-plan/new-video-kinds";
import { createVideoProject, importClips, savePlanAndKinds, skipToEditor, videoNameFrom, type BrokenClip, type PlanChoice } from "../../video-plan/new-video-actions";
import { DEFAULTS, nameVideoFromPlan } from "../../video-plan/journey-actions";
import { isDefaultName } from "../../video-plan/video-name";
import { useVideoPlan } from "../../video-plan/plan-commands";
import { askAgentToTidy } from "../../video-plan/script-context";
import "../editor/shell/shell.css";
import "./new-video/new-video.css";
import { BrokenRow, ClipRow, PendingRow } from "./new-video/ClipRow";
import { PlanPanel, usePastedPlan, type PlanTab } from "./new-video/PlanPanel";
import { modelDownload, useListeningLeft } from "./new-video/listening";
import { PathBar } from "./PathBar";
import { Cobble } from "../brand/Cobble";
import { TourMark } from "./TourMark";
import { noteNewVideo, noteStart } from "../../services/journey";
import { EMPTY_FACTS } from "../../video-plan/project-stage";

const NEW_VIDEO_PATH = "#/new-video";

export const NewVideoScreen: React.FC<{ projectId?: string }> = ({ projectId }) => {
  const t = useT();
  const { navigate } = useRouter();
  const [ownId, setOwnId] = useState<string | undefined>(projectId);
  const ownRef = useRef<string | undefined>(projectId);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const taken = useRef(false);
  const goneOn = useRef(false);
  const [over, setOver] = useState(false);
  const [adding, setAdding] = useState<string[]>([]);
  const [broken, setBroken] = useState<BrokenClip[]>([]);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState<"" | "skip" | "continue">("");
  // The sample shoot leaves its plan here, already pasted.
  const [pasted, setPasted] = useState(() => peekPlanTextForNewVideo() || unfinishedVideo(projectId)?.text || "");
  useEffect(() => forgetPlanTextForNewVideo(), []);
  const [tidied, setTidied] = useState(false);
  const [chosenTab, setChosenTab] = useState<PlanTab | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const openId = useProjectStore((s) => (s.hasOpenProject ? s.project.id : undefined));
  const mine = ownId !== undefined && openId === ownId;
  // A video that was planned first already has its name; one that starts here is called by its first clip until it has a plan.
  const name = useProjectStore((s) => s.project.name);
  const library = useProjectStore((s) => s.project.mediaLibrary.items);
  const items = useMemo(() => (mine ? library.filter((item) => !item.isPlaceholder) : []), [mine, library]);
  // A file that is in already has its own row: it is not also shown as being added.
  const waiting = useMemo(() => {
    const here = items.map((item) => item.name);
    return adding.filter((file) => { const at = here.indexOf(file); if (at >= 0) here.splice(at, 1); return at < 0; });
  }, [adding, items]);
  const planState = useVideoPlan();
  const existing = mine && planState && planState.plan.lines.length > 0 ? planState : undefined;
  const entries = useSourceTranscripts((s) => s.entries);
  const { kinds, retag } = useClipKinds(items, mine ? planState?.mediaKinds : undefined);
  const parsed = usePastedPlan(pasted);
  // Kept until the person goes on, so closing the tab halfway loses nothing.
  const hasPlan = Boolean(existing);
  useEffect(() => { if (mine && ownId && !hasPlan && !goneOn.current) keepUnfinished(ownId, pasted); }, [mine, ownId, hasPlan, pasted]);

  const tab: PlanTab = chosenTab ?? (existing ? "script" : "paste");
  // A plan that appears (the agent tidied the paste) is what to look at.
  useEffect(() => {
    if (tidied && existing?.plan.source === "agent") setChosenTab("script");
  }, [tidied, existing]);
  // Without a script the My script tab is gone.
  useEffect(() => {
    if (chosenTab === "script" && !existing) setChosenTab(null);
  }, [chosenTab, existing]);

  useEffect(() => startAgentBridge(), []);
  useEffect(() => { startAutoTranscribe(); void import("../../services/shots/shot-log").then((m) => m.startShotLog()); }, []);
  // A plan-first video reaches New video here: the time to its export is measured from now.
  useEffect(() => { if (projectId) noteNewVideo(projectId); }, [projectId]);

  /** The project this video lives in: the one named in the address, or a new one made now. */
  const ensureProject = useCallback(async (name: string): Promise<string> => {
    if (ownRef.current) return ownRef.current;
    const id = await createVideoProject(name);
    noteStart(id, "filmed");
    noteNewVideo(id);
    ownRef.current = id;
    setOwnId(id);
    // The address now names the project, so a reload comes back to it. No hashchange: this screen stays mounted.
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${NEW_VIDEO_PATH}?projectId=${encodeURIComponent(id)}`);
    return id;
  }, []);

  const addFiles = useCallback((files: readonly File[]) => {
    if (!files.length) return;
    setError("");
    setAdding((names) => [...names, ...files.map((file) => file.name)]);
    queue.current = queue.current.then(async () => {
      try {
        const id = await ensureProject(videoNameFrom(files));
        const problems = await importClips(files, id, undefined);
        if (problems.length) setBroken((known) => [...known, ...problems]);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
      } finally {
        setAdding((names) => names.filter((name) => !files.some((file) => file.name === name)));
      }
    });
  }, [ensureProject, t]);

  // Clips dropped on Home arrive already added.
  useEffect(() => {
    if (taken.current) return;
    taken.current = true;
    addFiles(takeClipsForNewVideo());
  }, [addFiles]);

  const tidy = useCallback(async (text: string): Promise<boolean> => {
    setError("");
    try {
      await ensureProject(t("New video"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
      return false;
    }
    const sent = askAgentToTidy(text);
    setTidied(sent);
    if (!sent) setError(t("Cobble is busy or asleep. Your text is kept; try again in a moment."));
    return sent;
  }, [ensureProject, t]);

  // Continue waits for transcription, so the plan never opens on "0 matched" just because the words aren't in yet.
  const progress = useMemo(() => transcribingProgress(clipStates(items, planState, entries)), [items, planState, entries]);
  const [waitingToGo, setWaitingToGo] = useState(false);
  const busy = adding.length > 0 || leaving !== "";
  /** Every clip with sound has its words, and there is at least one. */
  const heard = progress.total > 0 && progress.pending === 0 && items.every((item) => entries[item.id]?.status !== "error" && entries[item.id]?.status !== "offline");
  const pastedLines = parsed?.counts.lines ?? 0;
  const download = progress.pending > 0 ? modelDownload(entries) : null;
  const left = useListeningLeft(items, entries, progress.pending > 0);
  const listening = download && download.done >= download.total ? t("Getting ready to listen. This can take 2 minutes.")
    : download ? t("Downloading what I listen with, just this once: {done} of {total} MB.", download)
    : left === null ? t("Heard {done} of {total} clips.", { done: progress.done, total: progress.total })
    : left === 0 ? t("Heard {done} of {total} clips. Less than a minute left.", { done: progress.done, total: progress.total })
    : t("Heard {done} of {total} clips. About {minutes} min left.", { done: progress.done, total: progress.total, minutes: left });
  const why = busy && adding.length > 0 ? t("Adding your clips. {count} to go.", { count: Math.max(1, waiting.length) })
    : !items.length ? "add"
    : tab === "paste" && parsed && pastedLines === 0 ? t("I found no lines in that. Change it, or clear it.")
    : "";

  const choice = (): PlanChoice => {
    if (tab === "paste" && parsed && pastedLines > 0) return { use: "pasted", plan: parsed.plan };
    if (tab === "script" && existing) return { use: "existing" };
    return existing ? { use: "existing" } : { use: "none" };
  };

  const goOn = async () => {
    if (why || !ownRef.current) return;
    setLeaving("continue");
    setError("");
    try {
      await savePlanAndKinds(choice(), kinds);
      await nameVideoFromPlan();
      goneOn.current = true;
      finishedClips(ownRef.current);
      navigate("plan", { projectId: ownRef.current });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
      setLeaving("");
    }
  };

  // Pressed while transcribing: go on by itself once every clip is transcribed.
  useEffect(() => {
    if (waitingToGo && items.length > 0 && progress.pending === 0 && !why && !busy) {
      setWaitingToGo(false);
      void goOn();
    }
  }, [waitingToGo, items.length, progress.pending, why, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const skip = async () => {
    setLeaving("skip");
    setError("");
    try {
      await queue.current;
      if (!ownRef.current) await ensureProject(t("New video"));
      await skipToEditor();
      goneOn.current = true;
      if (ownRef.current) finishedClips(ownRef.current);
      navigate("editor");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
      setLeaving("");
    }
  };

  const clipCount = items.length;
  /** Something is still being added or heard: the button waits for it, and says so. */
  const byItself = waitingToGo ? ` ${t("Then I'll go on by myself.")}` : "";
  const waits = progress.pending > 0 || adding.length > 0;
  return (
    <div className="editor-shell cb-nv" data-testid="new-video-screen" data-project-id={ownId}>
      <header className="cb-nv-bar">
        <a href="#/home">{t("Home")}</a>
        <h1 data-testid="nv-title">{existing && !isDefaultName(name, DEFAULTS()) ? name : t("New video")}</h1>
      </header>
      {mine ? <PathBar current="clips" /> : <PathBar current="clips" facts={{ ...EMPTY_FACTS, start: "filmed" }} />}
      <TourMark mark="new-video" projectId={ownId} />
      <div className="cb-nv-body">
        <section
          className="cb-nv-card"
          aria-labelledby="nv-clips-heading"
          data-testid="nv-clips-section"
          onDragOver={(event) => { event.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            addFiles([...event.dataTransfer.files]);
          }}
        >
          <h2 id="nv-clips-heading" className="sr-only">{t("Your clips")}</h2>
          <div className="cb-nv-drop" data-testid="nv-drop" data-over={over || undefined} data-some={clipCount > 0 || adding.length > 0 || undefined}>
            {!clipCount && !adding.length && <Cobble size={120} place="new-video" />}
            <p>{t("Drop your clips here")}</p>
            <button type="button" className="cb-nv-btn" data-testid="nv-choose" onClick={() => picker.current?.click()}><FolderOpen aria-hidden /> {t("Choose files")}</button>
            <input ref={picker} data-testid="nv-files" type="file" multiple accept="video/*,audio/*,image/*" hidden onChange={(event) => { addFiles([...(event.target.files ?? [])]); event.target.value = ""; }} />
          </div>
          {(clipCount > 0 || adding.length > 0 || broken.length > 0) && (
            <ul className="cb-nv-clips" data-testid="nv-clips" aria-label={t("Clips added")}>
              {items.map((item) => (
                <ClipRow
                  key={item.id}
                  item={item}
                  entry={entries[item.id]}
                  tag={kinds[item.id] ?? null}
                  onRetag={(kind) => retag(item.id, kind)}
                  onRemove={() => void useProjectStore.getState().deleteMedia(item.id)}
                />
              ))}
              {waiting.map((name, index) => <PendingRow key={`${name}-${index}`} name={name} />)}
              {broken.map((clip, index) => <BrokenRow key={`${clip.name}-${index}`} clip={clip} onDismiss={() => setBroken((known) => known.filter((_, at) => at !== index))} />)}
            </ul>
          )}
        </section>
        <PlanPanel
          tab={tab}
          onTab={setChosenTab}
          text={pasted}
          onText={(text) => { setPasted(text); setTidied(false); }}
          parsed={parsed}
          existing={existing}
          projectId={ownId}
          onTidy={tidy}
          tidied={tidied}
        />
      </div>
      <footer className="cb-nv-foot">
        {clipCount > 0 && <span className="cb-nv-cobble"><Cobble size={56} place="new-video" here={{ awake: true, working: progress.pending > 0 }} /></span>}
        {error ? <p className="cb-nv-error" role="alert" data-testid="nv-error">{error}</p> : <p className="cb-nv-why" data-testid="nv-why" role="status">{(why === "add" ? "" : why && adding.length > 0 ? `${why}${byItself}` : why) || (progress.pending > 0 ? `${listening}${byItself}` : heard ? t("Heard every word. Ready when you are.") : "")}</p>}
        <button type="button" className="cb-nv-btn" data-testid="nv-skip" disabled={busy} onClick={() => void skip()}>{t("Skip to editor")}</button>
        {progress.pending > 0 && !why && (
          <button type="button" className="cb-nv-btn" data-quiet data-testid="nv-continue-anyway" disabled={busy} onClick={() => void goOn()}>{t("Go on with what's heard")}</button>
        )}
        <button
          type="button"
          className="cb-nv-btn cb-main"
          data-solid
          data-testid="nv-continue"
          data-waiting={waits || undefined}
          aria-pressed={waits ? waitingToGo : undefined}
          disabled={leaving !== "" || (Boolean(why) && adding.length === 0)}
          onClick={() => (waits ? setWaitingToGo(!waitingToGo) : void goOn())}
        >
          {waits ? t("Continue when heard") : t("Continue")}
        </button>
      </footer>
    </div>
  );
};
