import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Clapperboard, PenLine } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import "./home.css";
import { Mascot } from "../brand/Mascot";
import "../first-run/journey.css";
import { BuildCardLine } from "../video-plan/cut/BuildCardLine";
import type { AutoSaveMetadata } from "../../services/auto-save";
import { deleteProject, duplicateProject, groupSaves, listProjects, noteOpened, openedTimes, renameProject, type SavedProject } from "../../services/projects";
import { journeyOf } from "../../services/journey";
import { greetingName, useProfileStore } from "../../stores/profile-store";
import { NEXT_ACTION, NEXT_LABEL, projectStage, STAGE_LABEL, type NextAction } from "../../video-plan/project-stage";
import { savedFacts, useJourneys } from "../../video-plan/stage-facts";
import { ConnectionPill } from "./ConnectionPill";
import { ProfileMenu } from "./ProfileMenu";
import { HomeIdeas, NudgeLine } from "../buddy/HomeIdeas";
import { StreakGrid } from "./StreakGrid";

const StyleHost = lazy(() => import("../editor/StyleView").then((m) => ({ default: m.StyleHost })));

interface Props {
  saves: readonly AutoSaveMetadata[];
  /** Open a save. False means it could not be opened. */
  onOpen: (saveId: string) => boolean | void | Promise<boolean | void>;
  onNew: () => void;
  /** New video: clips and a plan together. Absent where that screen does not exist. */
  onNewVideo?: () => void;
  /** A project that has a plan and no clips: add the clips to it. */
  onAddClips?: (project: SavedProject) => void;
  /** Plan a video: a new plan-first project, on the script screen. */
  onPlanVideo?: () => Promise<void>;
  /** A project's one next-step button (Continue the script, Make the cut, Plan the next video); Open and Add clips have their own. */
  onNext?: (project: SavedProject, action: NextAction) => Promise<void> | void;
  /** Back to the project that is open. Absent when none is. */
  onClose?: () => void;
  /** The open project, which cannot be deleted from here. */
  openId?: string;
  /** Footage dropped on (or chosen in) the big drop zone: open New video with it already added. Throws to show a message. */
  onFootage?: (files: File[]) => Promise<void>;
  /** The sample shoot that ships with Cobble. */
  onSample?: () => Promise<void>;
}

/** More than this many projects and a search box appears. */
export const SEARCH_AFTER = 8;

/** A length as m:ss, or h:mm:ss. Empty when it is not known. */
export function lengthLabel(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

type Translate = (source: string, vars?: Record<string, string | number>) => string;
const plain: Translate = (source, vars) => source.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? ""));

export function editedLabel(at: number, now: number, t: Translate = plain): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return t("Edited just now");
  if (minutes < 60) return t("Edited {minutes} min ago", { minutes });
  return t("Edited {date}", { date: date.format(at) });
}

export function openedLabel(at: number, now: number, t: Translate = plain): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return t("Opened just now");
  if (minutes < 60) return t("Opened {minutes} min ago", { minutes });
  return t("Opened {date}", { date: date.format(at) });
}

/** The newer of when it was last opened and last edited, in words. */
export function whenLabel(project: SavedProject, opened: number | undefined, now: number, t: Translate = plain): string {
  return opened !== undefined && opened > project.editedAt ? openedLabel(opened, now, t) : editedLabel(project.editedAt, now, t);
}

const lastTouched = (project: SavedProject, opened: Record<string, number>) => Math.max(project.editedAt, opened[project.id] ?? 0);

/** Most recently opened or edited first. */
export function sortProjects(projects: readonly SavedProject[], opened: Record<string, number>): SavedProject[] {
  return [...projects].sort((a, b) => lastTouched(b, opened) - lastTouched(a, opened));
}

/**
 * Home, the real start: Cobble and one connection pill, a greeting, two large cards (Plan a video, I've filmed it: the
 * drop zone is part of it, and footage dropped anywhere on Home starts a new video), two small entries (a blank editor,
 * the sample shoot), then the videos kept in this browser, each with its stage and one next-step button.
 */
export function HomePage({ saves, onOpen, onNew, onNewVideo, onAddClips, onPlanVideo, onNext, onClose, openId, onFootage, onSample }: Props) {
  const t = useT();
  const [projects, setProjects] = useState<SavedProject[]>(() => groupSaves(saves));
  const [opened, setOpened] = useState(openedTimes);
  const [busy, setBusy] = useState("");
  const [renaming, setRenaming] = useState("");
  const [deleting, setDeleting] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const [query, setQuery] = useState("");
  const [over, setOver] = useState(false);
  const [starting, setStarting] = useState("");
  const working = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const name = useProfileStore((state) => greetingName(state.name));
  const journeys = useJourneys();

  useEffect(() => setProjects(groupSaves(saves)), [saves]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const run = async (id: string, work: () => Promise<unknown>, refresh = true) => {
    if (working.current) return;
    working.current = true;
    setBusy(id);
    setError("");
    try {
      await work();
      if (refresh) setProjects(await listProjects());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
    } finally {
      working.current = false;
      setBusy("");
      setNow(Date.now());
    }
  };

  const open = (project: SavedProject) => run(project.id, async () => {
    if (project.id === openId && onClose) {
      noteOpened(project.id);
      return onClose();
    }
    if ((await onOpen(project.saveId)) === false) throw new Error(t("“{name}” could not be opened. Nothing was changed. Try again.", { name: project.name }));
    noteOpened(project.id);
    setOpened(openedTimes());
  }, false);

  const begin = async (message: string, work: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setStarting(message);
    setError("");
    try {
      await work();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
    } finally {
      working.current = false;
      setStarting("");
    }
  };
  const startFrom = (files: File[]) => {
    if (!files.length || !onFootage) return;
    void begin(t("Starting…"), () => onFootage(files));
  };

  const next = (project: SavedProject, action: NextAction) => {
    if (action === "open") return void open(project);
    if (action === "add-clips" && onAddClips) return onAddClips(project);
    noteOpened(project.id);
    void run(project.id, async () => { await onNext?.(project, action); }, false);
  };

  const text = query.trim().toLowerCase();
  const shown = sortProjects(projects, opened).filter((project) => !text || project.name.toLowerCase().includes(text));
  const stages = useMemo(() => new Map(projects.map((project) => [project.id, projectStage(savedFacts(project))])), [projects, journeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = busy !== "" || starting !== "";

  return (
    <div
      data-testid="projects-page"
      aria-label={t("Your videos")}
      role="main"
      className="cb-home"
      onDragOver={(event) => { if (onFootage && event.dataTransfer.types.includes("Files")) { event.preventDefault(); setOver(true); } }}
      onDragLeave={(event) => { if (event.currentTarget === event.target) setOver(false); }}
      onDrop={(event) => {
        if (!onFootage) return;
        event.preventDefault();
        setOver(false);
        startFrom([...event.dataTransfer.files]);
      }}
    >
      <div className="cb-home-inner">
        <header className="cb-home-bar">
          <h1>Cobble</h1>
          <span className="cb-home-grow" />
          <ConnectionPill />
          {onClose && <button type="button" className="cb-btn" disabled={locked} onClick={onClose} aria-label={t("Close videos")}>{t("Back to editor")}</button>}
          <ProfileMenu />
        </header>

        <section className="cb-home-hello" aria-labelledby="home-hello">
          <div className="cb-home-hello-row">
            <h2 id="home-hello" className="cb-display" data-testid="home-greeting">{name ? t("Hi {name}", { name }) : t("Hi")}</h2>
            {/* One mascot per screen: with no videos yet it sits on the empty card below instead. */}
            {projects.length > 0 && <Mascot mood="happy" size={44} className="cb-mascot-hello" />}
          </div>
          <p>{t("What are you making today?")}</p>
          <NudgeLine now={now} />
        </section>

        <div className="cb-start">
          <button type="button" className="cb-start-card cb-start-main" data-testid="home-plan-video" data-main disabled={locked || !onPlanVideo} onClick={() => onPlanVideo && void begin(t("Starting…"), onPlanVideo)}>
            {/* The dither glow, on the card's right half only, never behind its words. */}
            <span className="dither cb-start-dither" aria-hidden="true" />
            <span className="cb-main-tile"><PenLine aria-hidden /></span>
            <div className="cb-start-words">
              <h3>{t("Plan a video")}</h3>
              <p>{t("Write the script and shot list, then film")}</p>
            </div>
          </button>
          <div
            className="cb-start-card"
            data-testid="home-drop"
            data-over={over || undefined}
            role="group"
            aria-label={t("I've filmed it")}
          >
            <button type="button" className="text-left" data-testid="home-new-video" disabled={locked || !onNewVideo} onClick={onNewVideo} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <Clapperboard aria-hidden />
              <div>
                <h3>{t("I've filmed it")}</h3>
                <p>{t("Drop your clips, add your plan if you have one")}</p>
              </div>
            </button>
            {onFootage && (
              <div className="cb-start-foot">
                {starting ? <span role="status">{starting}</span> : <>
                  <span>{t("Drop footage anywhere here, or")}</span>
                  <button type="button" className="cb-btn" disabled={locked} onClick={() => picker.current?.click()}>{t("Choose files")}</button>
                </>}
              </div>
            )}
            <input ref={picker} data-testid="home-files" type="file" multiple accept="video/*,audio/*,image/*" hidden onChange={(event) => { startFrom([...(event.target.files ?? [])]); event.target.value = ""; }} />
          </div>
        </div>
        <div className="cb-start-small">
          <button type="button" data-testid="home-new" disabled={locked} onClick={onNew}>{t("Open a blank editor")}</button>
          {onSample && <button type="button" data-testid="home-sample" disabled={locked} onClick={() => void begin(t("Opening the sample…"), onSample)}>{t("Try the sample shoot (about 2 minutes)")}</button>}
        </div>

        <HomeIdeas />

        <StreakGrid now={now} />

        {error && <p role="alert" className="cb-home-error">{error}</p>}
        {!projects.length ? (
          <div className="cb-home-empty-card">
            <Mascot mood="happy" size={72} className="cb-mascot-edge" />
            <p className="cb-home-empty" data-testid="home-empty">{t("Your videos will show up here")}</p>
          </div>
        ) : (
          <div className="cb-home-section">
            <h2>{t("Your videos")}</h2>
            <span className="cb-home-grow" />
            {projects.length > SEARCH_AFTER && (
              <input type="search" className="cb-home-search" data-testid="home-search" aria-label={t("Search videos")} placeholder={t("Search videos")} value={query} onChange={(event) => setQuery(event.target.value)} />
            )}
          </div>
        )}
        {!!projects.length && !shown.length && <p className="cb-home-empty">{t("No video matches that.")}</p>}
        <ul className="cb-home-grid">
          {shown.map((project) => {
            const stage = stages.get(project.id) ?? "editing";
            const action = NEXT_ACTION[stage];
            return (
              <li key={project.id} data-testid="project-card" data-stage={stage} className="cb-home-card">
                <button type="button" aria-label={t("Open {name}", { name: project.name })} disabled={locked} onClick={() => void open(project)} className="cb-home-thumb">
                  {project.thumbnailUrl
                    ? <img src={project.thumbnailUrl} alt="" />
                    : <span>{t("No picture yet")}</span>}
                </button>
                <div className="cb-home-meta">
                  {renaming === project.id ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        const value = new FormData(event.currentTarget).get("name");
                        void run(project.id, () => renameProject(project, String(value ?? ""))).then(() => setRenaming(""));
                      }}
                    >
                      <input name="name" aria-label={t("Video name")} defaultValue={project.name} autoFocus onKeyDown={(event) => { if (event.key === "Escape") setRenaming(""); }} className="cb-home-rename" />
                    </form>
                  ) : <div className="cb-home-name" title={project.name}>{project.name}</div>}
                  <div className="cb-home-sub">
                    <span className="cb-stage" data-testid="project-stage" data-stage={stage}>{t(STAGE_LABEL[stage])}</span>
                    {lengthLabel(project.duration) && <span data-testid="project-length">{lengthLabel(project.duration)}</span>}
                    <span>{busy === project.id ? t("Working…") : whenLabel(project, opened[project.id], now, t)}</span>
                  </div>
                  <BuildCardLine projectId={project.id} />
                  <button type="button" className="cb-btn cb-next" data-primary={action !== "open" || undefined} data-testid="project-next" data-action={action} disabled={locked} onClick={() => next(project, action)}>{t(NEXT_LABEL[action])}</button>
                  {deleting === project.id ? (
                    <div className="cb-home-confirm">
                      <p>{t("Delete this video and its media from this browser? Your original files stay. This cannot be undone.")}</p>
                      <button type="button" data-testid="project-delete-confirm" className="cb-home-danger" disabled={locked} onClick={() => void run(project.id, () => deleteProject(project)).then(() => setDeleting(""))}>{t("Delete")}</button>
                      <button type="button" onClick={() => setDeleting("")}>{t("Keep it")}</button>
                    </div>
                  ) : (
                    <div className="cb-home-actions">
                      {action !== "open" && <button type="button" disabled={locked} onClick={() => void open(project)}>{t("Open")}</button>}
                      <button type="button" disabled={locked} onClick={() => setRenaming(project.id)}>{t("Rename")}</button>
                      <button type="button" disabled={locked} onClick={() => void run(project.id, () => duplicateProject(project))}>{t("Duplicate")}</button>
                      {project.id !== openId && <button type="button" disabled={locked} onClick={() => setDeleting(project.id)}>{t("Delete")}</button>}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <Suspense fallback={null}><StyleHost /></Suspense>
    </div>
  );
}

/** Kept for the cards made before stages: a plan and no clips. */
export { needsClips } from "../../services/projects";
/** The stage a saved project is at (Home's label and button). */
export const stageOfSaved = (project: SavedProject) => projectStage(savedFacts(project, journeyOf(project.id)));
