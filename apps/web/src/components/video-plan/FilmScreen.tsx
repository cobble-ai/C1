/**
 * Film (#/project/<id>/film): the gap between the script and New video, as a small screen of its own. The shot
 * checklist from the script, "I've filmed it: add clips" as the main button and "Copy shot list" beside it.
 * Plan-first videos land here after the script.
 */
import React, { useMemo, useState } from "react";
import { checklistText, groupByShot } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { useVideoPlan } from "../../video-plan/plan-commands";
import { goAddClips } from "../../video-plan/journey-actions";
import "../first-run/journey.css";
import "./script/script.css";
import { PathBar } from "./PathBar";
import { ShotChecklist } from "./script/ShotChecklist";

export const FilmScreen: React.FC = () => {
  const t = useT();
  const state = useVideoPlan();
  const projectId = useProjectStore((s) => s.project.id);
  const groups = useMemo(() => groupByShot(state?.plan.lines ?? []), [state?.plan.lines]);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const ok = await navigator.clipboard?.writeText(checklistText(groups, state?.checklist ?? {})).then(() => true, () => false);
    setCopied(Boolean(ok));
    if (ok) window.setTimeout(() => setCopied(false), 1500);
  };
  const lines = state?.plan.lines.length ?? 0;
  return (
    <div className="cb-film" data-testid="film-screen">
      <header className="cb-film-bar">
        <a href="#/home">{t("Home")}</a>
        <h1>{t("Film")}</h1>
      </header>
      <PathBar current="film" />
      <div className="cb-film-body">
        <div className="cb-film-inner cb-script">
          <p>{lines ? t("Film each shot below. Tick them off as you go; say each line once or a few times, Cobble keeps the best clip.") : t("Your plan has no lines yet. Go back to Plan and write one first.")}</p>
          <ShotChecklist state={state} hideCopy />
          <div className="cb-film-actions">
            <button type="button" className="cb-btn cb-main" data-primary data-testid="film-add-clips" onClick={() => goAddClips(projectId)}>{t("I've filmed it: add clips")}</button>
            <button type="button" className="cb-btn" data-testid="film-copy" disabled={!groups.length} onClick={() => void copy()}>{copied ? t("Copied") : t("Copy shot list")}</button>
          </div>
        </div>
      </div>
    </div>
  );
};
