/**
 * Home (prompt 30): one slot asks, one box answers. The only big words are a question from Cobble, the box under it is
 * where the answer goes, and everything else is small: questions to answer when they're stuck, and their videos.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useLanguage, useT } from "@openreel/i18n/react";
import "./home.css";
import "../first-run/journey.css";
import type { AutoSaveMetadata } from "../../services/auto-save";
import { isSaved, saveCreator } from "../../services/buddy/buddy-api";
import { ideaById } from "../../services/buddy/ideas";
import { answerAsk, planAnswer, planIdea } from "../../services/buddy/idea-actions";
import { noteAnswered, settleYou, type Row } from "../../services/buddy/rows";
import { noteTheirWords } from "../../services/buddy/their-words";
import { isNonAnswer } from "../../services/buddy/words";
import { deleteProject, duplicateProject, groupSaves, listProjects, noteOpened, openedTimes, renameProject, type SavedProject } from "../../services/projects";
import { isEmptyDraft, tidyVideos, unnamed } from "../../services/tidy-videos";
import { journeyOf } from "../../services/journey";
import { projectStage } from "../../video-plan/project-stage";
import { savedFacts, useJourneys } from "../../video-plan/stage-facts";
import { Cobble } from "../brand/Cobble";
import { ConnectionPill } from "./ConnectionPill";
import { HomeBox, type Starts } from "./HomeBox";
import { ProfileMenu } from "./ProfileMenu";
import { Answers, hintFor, Question, Rows } from "./Slot";
import { useRows } from "./use-rows";
import { VideoCard, type CardActions, type HomeAction } from "./VideoCard";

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
  /** A new video, on the script screen; with words, they are its story, and files are only to look at. */
  onPlanVideo?: (words?: string, files?: File[]) => Promise<void>;
  /** What a video's card does next; Open and Add clips have their own. */
  onNext?: (project: SavedProject, action: HomeAction) => Promise<void> | void;
  /** Back to the project that is open. Absent when none is. */
  onClose?: () => void;
  /** The open project, which cannot be deleted from here. */
  openId?: string;
  /** Footage dropped anywhere (or chosen): open New video with it already added. Throws to show a message. */
  onFootage?: (files: File[]) => Promise<void>;
  /** The sample shoot that ships with Cobble. */
  onSample?: () => Promise<void>;
}

/** Two rows of videos. The rest, and a search box, are one tap away. */
export const FIRST_VIDEOS = 6;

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

/** The day it was last changed, as short as it can be: "Today", "Tuesday" within the week, else "12 Dec". */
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

/** Last worked on first. Looking at an old video moves nothing: it stays where its date says. */
export function sortProjects(projects: readonly SavedProject[]): SavedProject[] {
  return [...projects].sort((a, b) => b.editedAt - a.editedAt);
}

/** An Instagram profile and nothing else: somebody they like, not a story. */
const PROFILE = /^(@[\w.]+|(https?:\/\/)?(www\.)?instagram\.com\/(?!reel|p\/|tv\/)[\w.]+\/?(\?\S*)?)$/i;

export function HomePage({ saves, onOpen, onNew, onNewVideo, onAddClips, onPlanVideo, onNext, onClose, openId, onFootage, onSample }: Props) {
  const t = useT();
  const { locale } = useLanguage();
  const [projects, setProjects] = useState<SavedProject[]>(() => groupSaves(saves));
  const [opened, setOpened] = useState(openedTimes);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const [drafts, setDrafts] = useState(false);
  const [starting, setStarting] = useState("");
  const [note, setNote] = useState("");
  const [over, setOver] = useState(false);
  /** The row they tapped: its question is in the slot. */
  const [asked, setAsked] = useState<Row | null>(null);
  const was = useRef<string[]>([]);
  const box = useRef<HTMLTextAreaElement>(null);
  const working = useRef(false);
  const journeys = useJourneys();
  const home = useRows();

  useEffect(() => setProjects(groupSaves(saves)), [saves]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // Old videos with no name or picture get one from what is in them.
  useEffect(() => {
    let live = true;
    void tidyVideos(projects).then(async (changed) => { if (changed) { const next = await listProjects(); if (live) setProjects(next); } });
    return () => { live = false; };
  }, [projects]);

  const back = () => { setAsked(null); was.current = []; box.current?.focus(); };
  useEffect(() => {
    if (!asked) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) back(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [asked]);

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
    if ((await onOpen(project.saveId)) === false) throw new Error(t("“{name}” could not be opened. Nothing was changed. Try again.", { name: nameOnHome(project) }));
    noteOpened(project.id);
    setOpened(openedTimes());
  }, false);

  const begin = async (message: string, work: () => Promise<unknown>) => {
    if (working.current) return;
    working.current = true;
    setStarting(message);
    setNote("");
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

  const ask = (row: Row) => { was.current = [...was.current.filter((key) => key !== row.key), row.key]; setNote(""); setAsked(row); box.current?.focus(); };
  const somethingElse = () => { const next = home.another(was.current); if (next) ask(next); };
  /** Their answer to the question in the slot. */
  const answer = (row: Row, words: string) => {
    if (row.you) {
      const handle = row.you;
      return void begin("", async () => {
        const said = await settleYou(handle, /^(y|yes|yeah|yep|it is|that's me|me)\b/i.test(words) || words === t("Yes"));
        noteAnswered(row);
        home.used(row);
        back();
        setNote(t(said));
      });
    }
    // “Not sure” is no video: they get another one to answer.
    if (isNonAnswer(words)) return somethingElse();
    void begin(t("Starting…"), async () => {
      noteAnswered(row);
      if (row.idea && ideaById(row.idea.id)) {
        answerAsk(row.idea.id, words);
        await planIdea(row.idea.id);
      } else await planAnswer(row.question, words);
    });
  };
  const send = (words: string, files: File[]) => {
    if (asked) return answer(asked, words);
    if (!files.length && PROFILE.test(words)) {
      return void begin("", async () => {
        const problem = isSaved(words.replace(/^@/, "")) ? null : await saveCreator(/^(@|https?:)/i.test(words) ? words : `https://${words}`);
        setNote(t(problem ?? "Saved. I'll look for their new reels."));
      });
    }
    noteTheirWords(words);
    if (onPlanVideo) void begin(t("Starting…"), () => onPlanVideo(words, files));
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

  const nameOnHome = (project: SavedProject) => (unnamed(project) ? t(project.clipCount ? "Clips from {day}" : "Video from {day}", { day: shortDay(project.editedAt, now, locale) }) : project.name);
  const text = query.trim().toLowerCase();
  const sorted = sortProjects(projects);
  const videos = sorted.filter((project) => !isEmptyDraft(project));
  const empties = sorted.filter(isEmptyDraft);
  const found = videos.filter((project) => !text || nameOnHome(project).toLowerCase().includes(text));
  const shown = all ? found : videos.slice(0, FIRST_VIDEOS);
  const stages = useMemo(() => new Map(projects.map((project) => [project.id, projectStage(savedFacts(project))])), [projects, journeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = busy !== "" || starting !== "";
  const starts: Starts = {
    locked, starting,
    nothing: onPlanVideo && (() => void begin(t("Starting…"), () => onPlanVideo())),
    newVideo: onNewVideo,
    footage: onFootage && startFrom,
    blank: onNew,
    sample: onSample && (() => void begin(t("Opening the sample…"), onSample)),
  };
  const card = (project: SavedProject, empty = false) => (
    <VideoCard
      key={project.id} project={project} stage={stages.get(project.id) ?? "editing"} empty={empty}
      name={empty && unnamed(project) ? t("Draft from {day}", { day: shortDay(project.editedAt, now, locale) }) : nameOnHome(project)}
      about={[nameOnHome(project), whenLabel(project, opened[project.id], now, t), lengthLabel(project.duration)].filter(Boolean).join(" · ")}
      busy={busy === project.id} locked={locked} isOpen={project.id === openId} act={act}
    />
  );

  return (
    <div
      data-testid="projects-page"
      aria-label={t("Home")}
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
        {/* i18n-ignore: the name, the same in every language */}
        <span className="cb-home-name">Cobble</span>
        <ConnectionPill />
        <ProfileMenu onBack={onClose} streak />
      </header>
      <div className="cb-home-col" data-testid="home-drop" data-over={over || undefined}>
        <div className="cb-slot" data-testid="home-slot" data-asked={asked?.key}>
          <span className="cb-perch"><Cobble size={86} place="home" here={{ awake: true, asking: Boolean(asked), ...(home.thinking ? { thinking: true } : {}), stuck: false }} /></span>
          <Question id="home-question">{asked ? asked.question : t("What are we making?")}</Question>
        </div>
        <HomeBox
          starts={starts} box={box} labelledBy="home-question" answering={asked?.key} note={note}
          placeholder={asked ? hintFor(asked.question, t) : t("Tell me what happened, or paste a link")} onSend={send} onBack={back}
        />
        {error && <p role="alert" className="cb-home-error">{error}</p>}
        <div className="cb-under">
          {asked ? <Answers row={asked} locked={locked} onTap={(words) => answer(asked, words)} onElse={somethingElse} />
            : home.rows.length > 0 && <Rows home={home} locked={locked} onAsk={ask} />}
        </div>
        {videos.length > 0 && (
          <section className="cb-videos" aria-labelledby="home-videos">
            <div className="cb-videos-top">
              <h2 id="home-videos">{t("Your videos")}</h2>
              {all && videos.length > FIRST_VIDEOS && <label className="cb-home-search"><Search aria-hidden /><input type="search" data-testid="home-search" aria-label={t("Search videos")} placeholder={t("Search")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
            </div>
            <ul className="cb-video-grid">{shown.map((project) => card(project))}</ul>
            {all && !found.length && <p className="cb-lab">{t("No video matches that.")}</p>}
          </section>
        )}
        {(videos.length > FIRST_VIDEOS || empties.length > 0) && (
          <div className="cb-videos-foot">
            {videos.length > FIRST_VIDEOS && <button type="button" className="cb-tap" data-quiet data-testid="videos-all" aria-expanded={all} onClick={() => { setAll((on) => !on); setQuery(""); }}>{all ? t("Show fewer") : t("All {count} videos", { count: videos.length })}</button>}
            {empties.length > 0 && <button type="button" className="cb-tap" data-quiet data-testid="videos-empty" aria-expanded={drafts} onClick={() => setDrafts((on) => !on)}>{empties.length === 1 ? t("1 empty draft") : t("{count} empty drafts", { count: empties.length })}</button>}
          </div>
        )}
        {drafts && empties.length > 0 && <ul className="cb-video-grid" data-testid="empty-drafts">{empties.map((project) => card(project, true))}</ul>}
      </div>
      <Suspense fallback={null}><StyleHost /></Suspense>
    </div>
  );
}

/** Kept for the cards made before stages: a plan and no clips. */
export { needsClips } from "../../services/projects";
/** The stage a saved project is at (Home's label and button). */
export const stageOfSaved = (project: SavedProject) => projectStage(savedFacts(project, journeyOf(project.id)));
