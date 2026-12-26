/** When a screen crashes: what happened, what is safe, and the two things to do. Uses no store: one may be the cause. */
import { useT } from "@openreel/i18n/react";
import { openProblemReport } from "../../services/problem-log";
import "./problem-report.css";

export function CrashScreen() {
  const t = useT();
  return (
    <div className="cb-crash" role="alert" data-testid="crash-screen">
      <div>
        <h1>{t("This screen stopped working")}</h1>
        <p>{t("Cobble saves your video as you work. Reload to carry on.")}</p>
        <div className="cb-crash-row">
          <button type="button" data-main data-testid="crash-reload" onClick={() => window.location.reload()}>{t("Reload")}</button>
          <button type="button" data-testid="crash-home" onClick={() => { window.location.hash = "#/"; window.location.reload(); }}>{t("Go to Home")}</button>
          <button type="button" data-testid="something-wrong" onClick={openProblemReport}>{t("Something wrong?")}</button>
        </div>
      </div>
    </div>
  );
}
