/**
 * "Last time, in one line" (prompt 21), above the box on the plan start screen: the newest exported video other than
 * this one, e.g. "Last video: *Why I built my own editor* · 48 s · Storytime · exported 2 days ago". Clicking it opens
 * that video in the editor, as Home's Open does. A quiet text link: the start box keeps the screen's attention.
 */
import { useEffect, useMemo, useState } from "react";
import { useLanguage, useT } from "@openreel/i18n/react";
import { allExports, allJourneys } from "../../../services/journey";
import { listProjects, type SavedProject } from "../../../services/projects";
import { useJourneys } from "../../../video-plan/stage-facts";
import { ensureProjectOpen } from "../VideoPlanRoute";
import "../second-video.css";

/** "2 days ago", "1 hour ago", "now", in the app's language. */
export function agoLabel(at: number, now: number, locale: string): string {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const seconds = Math.round((at - now) / 1000);
  const minutes = Math.round(seconds / 60);
  const hours = Math.round(minutes / 60);
  const days = Math.round(hours / 24);
  if (Math.abs(seconds) < 60) return format.format(0, "second");
  if (Math.abs(minutes) < 60) return format.format(minutes, "minute");
  if (Math.abs(hours) < 24) return format.format(hours, "hour");
  if (Math.abs(days) < 7) return format.format(days, "day");
  if (Math.abs(days) < 35) return format.format(Math.round(days / 7), "week");
  return format.format(Math.round(days / 30), "month");
}

export function LastVideo({ projectId }: { projectId: string }) {
  const t = useT();
  const { locale } = useLanguage();
  const journeys = useJourneys();
  const [saved, setSaved] = useState<SavedProject[] | null>(null);
  useEffect(() => {
    let live = true;
    void listProjects().then((all) => { if (live) setSaved(all); }).catch(() => undefined);
    return () => { live = false; };
  }, [projectId]);

  const last = useMemo(() => {
    if (!saved) return null;
    const byId = new Map(saved.map((project) => [project.id, project]));
    const record = allExports(allJourneys()).find((item) => item.projectId !== projectId && byId.has(item.projectId));
    return record ? { record, project: byId.get(record.projectId)! } : null;
  }, [saved, journeys, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!last) return null;
  const { record, project } = last;
  const seconds = Math.round(record.seconds || project.duration || 0);
  // Leave the script route first: while it shows, it keeps its own project open and would undo the switch.
  const open = () => {
    window.location.hash = "#/editor";
    void ensureProjectOpen(project.id);
  };

  return (
    <button type="button" className="cb-last-video" data-testid="last-video" onClick={open}>
      <span>{t("Last video:")}</span>{" "}
      <em>{project.name || t("Untitled video")}</em>
      {seconds > 0 && <><span aria-hidden="true"> · </span><span className="cb-last-video-num">{t("{seconds} s", { seconds })}</span></>}
      {project.format && <><span aria-hidden="true"> · </span><span>{project.format}</span></>}
      <span aria-hidden="true"> · </span>
      <span>{t("exported {when}", { when: agoLabel(record.at, Date.now(), locale) })}</span>
    </button>
  );
}
