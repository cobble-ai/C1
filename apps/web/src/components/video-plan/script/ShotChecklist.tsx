import { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { checklistText, groupByShot, type ProjectVideoPlan } from "@openreel/core";
import { useT } from "@openreel/i18n/react";
import { tickShot } from "../../../video-plan/script-actions";

/** `hideCopy`: the Film screen has its own Copy shot list beside its main button. */
export function ShotChecklist({ state, hideCopy = false }: { state: ProjectVideoPlan | undefined; hideCopy?: boolean }) {
  const t = useT();
  const groups = useMemo(() => groupByShot(state?.plan.lines ?? []), [state?.plan.lines]);
  const ticks = state?.checklist ?? {};
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const ok = await navigator.clipboard?.writeText(checklistText(groups, ticks)).then(() => true, () => false);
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
      {!hideCopy && <p style={{ marginTop: 12 }}>
        <button type="button" className="cb-script-btn" data-testid="shot-copy" onClick={() => void copy()}>
          <Copy aria-hidden /> {copied ? t("Copied") : t("Copy as text")}
        </button>
      </p>}
    </div>
  );
}
