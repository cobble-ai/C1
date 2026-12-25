import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { useLanguage, useT } from "@openreel/i18n/react";
import "./home.css";
import "../first-run/journey.css";
import type { AutoSaveMetadata } from "../../services/auto-save";
import { deleteProject, duplicateProject, groupSaves, listProjects, noteOpened, openedTimes, renameProject, type SavedProject } from "../../services/projects";
import { journeyOf } from "../../services/journey";
import { typedToCobble } from "../../services/buddy/talk";
import { projectStage, type NextAction } from "../../video-plan/project-stage";
import { savedFacts, useJourneys } from "../../video-plan/stage-facts";
import { Cobble } from "../brand/Cobble";
import { ConnectionPill } from "./ConnectionPill";
import { ProfileMenu } from "./ProfileMenu";
import { StartBox, type Starts } from "./StartBox";
import { StreakDots } from "./StreakGrid";
import { VideoCard, type CardActions } from "./VideoCard";
import { BeatTaps, BeatWords, SourceChip } from "./talk/TalkParts";
import { Thread } from "./talk/Thread";
import { useTalkBeat, type TalkBeat } from "./talk/use-talk-beat";
import { HOME_VERSIONS, homeAsked, setHome, type HomeVersion } from "./home-version";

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
  /** Plan a video: a new plan-first project, on the script screen; with words, they are its story. */
  onPlanVideo?: (words?: string) => Promise<void>;
  /** A project's one next-step button (Continue the script, Make the cut, Plan the next video); Open and Add clips have their own. */
  onNext?: (project: SavedProject, action: NextAction) => Promise<void> | void;
  /** Back to the project that is open. Absent when none is. */
  onClose?: () => void;
  /** The open project, which cannot be deleted from here. */
  openId?: string;
  /** Footage dropped anywhere (or chosen): open New video with it already added. Throws to show a message. */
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

/** The day it was last touched, as short as it can be: "Today", "Tuesday" within the week, else "12 Dec". */
export function shortDay(at: number, now: number, locale?: string): string {
  if (!Number.isFinite(at)) return "";
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days <= 1) {
    const word = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-Math.max(0, days), "day");
    return word.charAt(0).toUpperCase() + word.slice(1);
  }
  return new Intl.DateTimeFormat(locale, days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" }).format(at);
}

/** Most recently opened or edited first. */
export function sortProjects(projects: readonly SavedProject[], opened: Record<string, number>): SavedProject[] {
  return [...projects].sort((a, b) => lastTouched(b, opened) - lastTouched(a, opened));
}

/** How Cobble and the start meet, in each of the three Homes. */
interface HeadProps { talk: TalkBeat; starts: Starts; typing: boolean; setTyping: (on: boolean) => void; say: (text: string) => void }

/** Home 1, "One box": Cobble sits on the box, says one thing under it, and the same box answers it. */
function OneBox({ talk, starts, typing, setTyping, say }: HeadProps) {
  const t = useT();
  const { beat } = talk;
  return (
    <section className="cb-one" aria-label={t("Start a video")}>
      <StartBox starts={starts} asked={beat.kind === "ask"} reply={typing ? { ask: t("Tell Cobble"), send: say, close: () => setTyping(false) } : undefined}>
        <span className="cb-perch"><Cobble size={92} place="home" here={talk.here} /></span>
      </StartBox>
      <div className="cb-one-talk" data-testid="cobble-line" data-beat={beat.kind}>
        <BeatWords beat={beat} reply={talk.reply} or />
        {beat.kind === "idea" && <SourceChip idea={beat.idea} />}
        <BeatTaps beat={beat} behind={talk.behind} onType={() => setTyping(true)} />
      </div>
    </section>
  );
}

export function HomePage({ saves, onOpen, onNew, onNewVideo, onAddClips, onPlanVideo, onNext, onClose, openId, onFootage, onSample }: Props) {
  const t = useT();
  const { locale } = useLanguage();
  const [projects, setProjects] = useState<SavedProject[]>(() => groupSaves(saves));
  const [opened, setOpened] = useState(openedTimes);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const [query, setQuery] = useState("");
  const [starting, setStarting] = useState("");
  const [over, setOver] = useState(false);
  const [typing, setTyping] = useState(false);
  const [home, setVersion] = useState<HomeVersion>(() => homeAsked().version);
  const working = useRef(false);
  const journeys = useJourneys();
  const talk = useTalkBeat(now);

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

  const act: CardActions = {
    open: (project) => void open(project),
    next: (project, action) => {
      if (action === "open") return void open(project);
      if (action === "add-clips" && onAddClips) return onAddClips(project);
      noteOpened(project.id);
      void run(project.id, async () => { await onNext?.(project, action); }, false);
    },
    rename: (project, name) => run(project.id, () => renameProject(project, name)),
    duplicate: (project) => void run(project.id, () => duplicateProject(project)),
    remove: (project) => run(project.id, () => deleteProject(project)),
  };

  const text = query.trim().toLowerCase();
  const shown = sortProjects(projects, opened).filter((project) => !text || project.name.toLowerCase().includes(text));
  const stages = useMemo(() => new Map(projects.map((project) => [project.id, projectStage(savedFacts(project))])), [projects, journeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = busy !== "" || starting !== "";
  const starts: Starts = {
    locked, starting,
    plan: onPlanVideo && ((words) => void begin(t("Starting…"), () => (words ? onPlanVideo(words) : onPlanVideo()))),
    newVideo: onNewVideo,
    footage: onFootage && startFrom,
    blank: onNew,
    sample: onSample && (() => void begin(t("Opening the sample…"), onSample)),
  };
  const say = (words: string) => { setTyping(false); void typedToCobble(words, talk.beat); };

  const cards = shown.map((project) => (
    <VideoCard
      key={project.id} project={project} stage={stages.get(project.id) ?? "editing"} length={lengthLabel(project.duration)}
      when={{ short: shortDay(lastTouched(project, opened), now, locale), long: whenLabel(project, opened[project.id], now, t) }}
      busy={busy === project.id} locked={locked} isOpen={project.id === openId} act={act}
    />
  ));
  const search = projects.length > SEARCH_AFTER && (
    <label className="cb-home-search"><Search aria-hidden /><input type="search" data-testid="home-search" aria-label={t("Search videos")} placeholder={t("Search")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
  );
  const section = (
    <div className="cb-home-section">
      <h2>{t("Your videos")}</h2>
      <StreakDots now={now} />
      <span className="cb-home-grow" />
      {search}
    </div>
  );
  const empty = !projects.length && (
    <div className="cb-home-empty-row" data-testid="home-empty">
      <p className="cb-home-quiet">{t("Your videos will show up here")}</p>
      {onSample && <button type="button" className="cb-tap" data-testid="home-sample-first" disabled={locked} onClick={starts.sample}>{t("Try the sample shoot")}</button>}
    </div>
  );
  const none = !!projects.length && !shown.length && <p className="cb-home-quiet">{t("No video matches that.")}</p>;
  const wrong = error && <p role="alert" className="cb-home-error">{error}</p>;
  const head: HeadProps = { talk, starts, typing, setTyping, say };

  return (
    <div
      data-testid="projects-page"
      data-home={home}
      aria-label={t("Your videos")}
      role="main"
      className="cb-home"
      onDragOver={(event) => { if (onFootage && event.dataTransfer.types.includes("Files")) { event.preventDefault(); setOver(true); } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => {
        if (!onFootage) return;
        event.preventDefault();
        setOver(false);
        startFrom([...event.dataTransfer.files]);
      }}
    >
      <header className="cb-home-bar">
        <h1>Cobble</h1>
        <span className="cb-home-grow" />
      {homeAsked().asked && (
          <nav className="cb-home-switch" aria-label={t("Three ways Home could be")}>
            {HOME_VERSIONS.map((one) => <button key={one} type="button" aria-pressed={one === home} data-testid={`home-version-${one}`} onClick={() => { setHome(one); setVersion(one); setTyping(false); }}>{one}</button>)}
          </nav>
        )}
        <ConnectionPill />
        {onClose && <button type="button" className="cb-round" disabled={locked} onClick={onClose} aria-label={t("Close videos")} title={t("Back to editor")}><ArrowLeft aria-hidden /></button>}
        <ProfileMenu />
      </header>
      <div className="cb-home-inner" data-testid="home-drop" data-over={over || undefined}>
        {home === "1" && <>
          <OneBox {...head} />
          {wrong}
          {projects.length > 0 && section}
          {empty}{none}
          <ul className="cb-home-grid">{cards}</ul>
        </>}
        {home === "2" && (
          <div className="cb-two">
            <div className="cb-two-main">
              <StartBox starts={starts} words={false} />
              {wrong}
              {projects.length > 0 && section}
              {empty}{none}
              <ul className="cb-home-grid">{cards}</ul>
            </div>
            <Thread talk={talk} say={say} />
          </div>
        )}
        {home === "3" && <>
          {wrong}
          <div className="cb-three">
            <section className="cb-slot" aria-label={t("Start a video")} data-testid="next-video">
              <div className="cb-slot-talk" data-testid="cobble-line" data-beat={talk.beat.kind}>
                <BeatWords beat={talk.beat} reply={talk.reply} />
                {talk.beat.kind === "idea" && <SourceChip idea={talk.beat.idea} />}
                <BeatTaps beat={talk.beat} behind={talk.behind} onType={() => setTyping(true)} />
              </div>
              <StartBox starts={starts} rows={1} asked={talk.beat.kind === "ask"} reply={typing ? { ask: t("Tell Cobble"), send: say, close: () => setTyping(false) } : undefined}>
                <span className="cb-perch"><Cobble size={104} place="home" here={talk.here} /></span>
              </StartBox>
            </section>
            <div>
              {projects.length > 0 && section}
              {empty}{none}
              <ul className="cb-home-grid">{cards}</ul>
            </div>
          </div>
        </>}
      </div>
      <Suspense fallback={null}><StyleHost /></Suspense>
    </div>
  );
}

/** Kept for the cards made before stages: a plan and no clips. */
export { needsClips } from "../../services/projects";
/** The stage a saved project is at (Home's label and button). */
export const stageOfSaved = (project: SavedProject) => projectStage(savedFacts(project, journeyOf(project.id)));
