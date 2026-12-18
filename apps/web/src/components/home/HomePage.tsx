import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@openreel/i18n/react";
import { connectionLine } from "../../agent-bridge/AgentBridgeChip";
import { getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../agent-bridge/client";
import { usePanel } from "../../agent-bridge/agent-panel";
import "./home.css";
import { BuildCardLine } from "../video-plan/cut/BuildCardLine";
import type { AutoSaveMetadata } from "../../services/auto-save";
import { deleteProject, duplicateProject, groupSaves, listProjects, needsClips, noteOpened, openedTimes, renameProject, type SavedProject } from "../../services/projects";

interface Props {
  saves: readonly AutoSaveMetadata[];
  /** Open a save. False means it could not be opened. */
  onOpen: (saveId: string) => boolean | void | Promise<boolean | void>;
  onNew: () => void;
  /** New video: clips and a plan together. Absent where that screen does not exist. */
  onNewVideo?: () => void;
  /** A project that has a plan and no clips: add the clips to it. */
  onAddClips?: (project: SavedProject) => void;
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
 * Home: the projects kept in this browser as a grid of pictures (name, length, when last edited), a big drop zone that
 * starts a new project from footage, New project, and one line about the agent. Search shows with more than 8 projects.
 */
export function HomePage({ saves, onOpen, onNew, onNewVideo, onAddClips, onClose, openId, onFootage, onSample }: Props) {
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
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((state) => state.cli);

  useEffect(() => setProjects(groupSaves(saves)), [saves]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => startAgentBridge(), []);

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

  const text = query.trim().toLowerCase();
  const shown = sortProjects(projects, opened).filter((project) => !text || project.name.toLowerCase().includes(text));
  const line = connectionLine(bridge, cli);
  const locked = busy !== "" || starting !== "";

  return (
    <div data-testid="projects-page" aria-label={t("Your projects")} role="main" className="cb-home">
      <div className="cb-home-inner">
        <header className="cb-home-bar">
          <h1>Cobble</h1>
          {projects.length > SEARCH_AFTER && (
            <input type="search" className="cb-home-search" data-testid="home-search" aria-label={t("Search projects")} placeholder={t("Search projects")} value={query} onChange={(event) => setQuery(event.target.value)} />
          )}
          <span className="cb-home-grow" />
          <div className="cb-conn" data-testid="home-agent" data-connected={line.ok} role="status">
            <span className="cb-dot" data-ok={line.ok} aria-hidden />
            <span className="truncate" title={line.text}>{line.text}</span>
          </div>
          {onClose && <button type="button" className="cb-btn" disabled={locked} onClick={onClose} aria-label={t("Close projects")}>{t("Back to editor")}</button>}
          <button type="button" className="cb-btn" data-testid="home-new" disabled={locked} onClick={onNew}>{t("New project")}</button>
          {onNewVideo && <button type="button" className="cb-btn" data-primary data-testid="home-new-video" disabled={locked} onClick={onNewVideo}>{t("New video")}</button>}
        </header>

        {onFootage && (
          <section
            className="cb-home-drop"
            data-testid="home-drop"
            data-over={over || undefined}
            aria-label={t("Drop footage to start a new video")}
            onDragOver={(event) => { event.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              startFrom([...event.dataTransfer.files]);
            }}
          >
            {starting ? <p role="status">{starting}</p> : (
              <>
                <p className="cb-home-drop-title">{t("Drop footage here to start a new video")}</p>
                <div className="cb-home-drop-actions">
                  <button type="button" className="cb-btn" disabled={locked} onClick={() => picker.current?.click()}>{t("Choose files")}</button>
                  {onSample && <button type="button" className="cb-btn" disabled={locked} onClick={() => void begin(t("Opening the sample…"), onSample)}>{t("Open the sample shoot")}</button>}
                </div>
              </>
            )}
            <input ref={picker} data-testid="home-files" type="file" multiple accept="video/*,audio/*,image/*" hidden onChange={(event) => { startFrom([...(event.target.files ?? [])]); event.target.value = ""; }} />
          </section>
        )}

        {error && <p role="alert" className="cb-home-error">{error}</p>}
        {!projects.length && <p className="cb-home-empty">{t("No projects yet. Start a new one.")}</p>}
        {!!projects.length && !shown.length && <p className="cb-home-empty">{t("No project matches that.")}</p>}
        <ul className="cb-home-grid">
          {shown.map((project) => (
            <li key={project.id} data-testid="project-card" className="cb-home-card">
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
                      const name = new FormData(event.currentTarget).get("name");
                      void run(project.id, () => renameProject(project, String(name ?? ""))).then(() => setRenaming(""));
                    }}
                  >
                    <input name="name" aria-label={t("Project name")} defaultValue={project.name} autoFocus onKeyDown={(event) => { if (event.key === "Escape") setRenaming(""); }} className="cb-home-rename" />
                  </form>
                ) : <div className="cb-home-name" title={project.name}>{project.name}</div>}
                <div className="cb-home-sub">
                  {lengthLabel(project.duration) && <span data-testid="project-length">{lengthLabel(project.duration)}</span>}
                  <span>{busy === project.id ? t("Working…") : whenLabel(project, opened[project.id], now, t)}</span>
                </div>
                <BuildCardLine projectId={project.id} />
                {deleting === project.id ? (
                  <div className="cb-home-confirm">
                    <p>{t("Delete this project and its media from this browser? Your original files stay. This cannot be undone.")}</p>
                    <button type="button" data-testid="project-delete-confirm" className="cb-home-danger" disabled={locked} onClick={() => void run(project.id, () => deleteProject(project)).then(() => setDeleting(""))}>{t("Delete")}</button>
                    <button type="button" onClick={() => setDeleting("")}>{t("Keep it")}</button>
                  </div>
                ) : (
                  <div className="cb-home-actions">
                    {onAddClips && needsClips(project) && <button type="button" data-testid="project-add-clips" disabled={locked} onClick={() => onAddClips(project)}>{t("Add clips")}</button>}
                    <button type="button" disabled={locked} onClick={() => void open(project)}>{t("Open")}</button>
                    <button type="button" disabled={locked} onClick={() => setRenaming(project.id)}>{t("Rename")}</button>
                    <button type="button" disabled={locked} onClick={() => void run(project.id, () => duplicateProject(project))}>{t("Duplicate")}</button>
                    {project.id !== openId && <button type="button" disabled={locked} onClick={() => setDeleting(project.id)}>{t("Delete")}</button>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
