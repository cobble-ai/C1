import { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { checklistText, easyShotsList, easyTick, easyShotLine, groupByShot, type ProjectVideoPlan } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { useEasyShots } from "../../../services/shots/easy-shots";
import { tickShot } from "../../../video-plan/script-actions";

/** What Copy puts on the clipboard: the plan's shots, then the easy ones to film besides. */
export function shotListText(state: ProjectVideoPlan | undefined): string {
  const lines = state?.plan.lines ?? [], ticks = state?.checklist ?? {};
  const easy = (state?.easyShots?.shots ?? []).filter((shot) => lines.some((line) => line.id === shot.lineId));
  return [checklistText(groupByShot(lines), ticks), ...(easy.length ? ["", easyShotsList(easy, lines, ticks)] : [])].join("\n");
}

/** `hideCopy`: the Film screen has its own Copy shot list beside its main button. */
export function ShotChecklist({ state, hideCopy = false }: { state: ProjectVideoPlan | undefined; hideCopy?: boolean }) {
  const t = useT();
  const groups = useMemo(() => groupByShot(state?.plan.lines ?? []), [state?.plan.lines]);
  const ticks = state?.checklist ?? {};
  const { shots: easy, asking } = useEasyShots(state);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const ok = await navigator.clipboard?.writeText(shotListText(state)).then(() => true, () => false);
    setCopied(Boolean(ok));
    if (ok) window.setTimeout(() => setCopied(false), 1500);
  };
  if (!groups.length) return <p className="cb-script-ok">{t("Write a line first. The shots to film are listed here.")}</p>;
  return (
    <div data-testid="shot-checklist">
      <ul className="cb-script-shots">
        {groups.map((group) => (
          <li key={group.key}>
            <label>
              <input type="checkbox" checked={Boolean(ticks[group.key])} onChange={(event) => void tickShot(group.key, event.target.checked)} data-testid="shot-tick" />
              <span>
                <span className="title">{group.title}</span>
                <br />
                <span className="lines">{group.lines}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {(easy.length > 0 || asking) && (
        <section className="cb-easy-shots" aria-labelledby="easy-shots-title" data-testid="easy-shots">
          <h3 id="easy-shots-title">{t("Easy extras")}</h3>
          <p className="lines">{easy.length ? t("A minute each with your phone. They go over your voice.") : t("I'm thinking of easy things to film…")}</p>
          <ul className="cb-script-shots">
            {easy.map((shot) => (
              <li key={shot.lineId}>
                <label>
                  <input type="checkbox" checked={Boolean(ticks[easyTick(shot.lineId)])} onChange={(event) => void tickShot(easyTick(shot.lineId), event.target.checked)} data-testid="easy-tick" />
                  <span><span className="title">{shot.shot}</span><br /><span className="lines">{easyShotLine(shot, state?.plan.lines ?? [])}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!hideCopy && <p style={{ marginTop: 12 }}>
        <button type="button" className="cb-script-btn" data-testid="shot-copy" onClick={() => void copy()}>
          <Copy aria-hidden /> {copied ? t("Copied") : t("Copy as text")}
        </button>
      </p>}
    </div>
  );
}
