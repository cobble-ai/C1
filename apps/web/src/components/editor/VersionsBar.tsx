import { useState } from "react";
import { Check, MoreHorizontal, Plus } from "lucide-react";
import { currentVersion, versionLength } from "@openreel/core";
import { useVersions } from "../../stores/versions-store";
import { forkOntoNewVersion, switchToVersion } from "../../agent-bridge/version-timeline";
import { exportVersionsAsVideo } from "../../agent-bridge/export-mp4";
import { useT } from "@openreel/i18n/react";

const ROW = "flex min-h-11 items-center gap-1.5 rounded px-2 text-fg-2 hover:bg-hover hover:text-fg";

/** Switch, compare, and export cuts. Playback of the openings shares one clock. */
export function VersionsBar() {
  const t = useT();
  const versions = useVersions();
  const set = versions.set;
  const current = currentVersion(set);
  const [compare, setCompare] = useState<string[]>([]);
  const [loop, setLoop] = useState(false);
  const [more, setMore] = useState(false);
  const chosen = set.versions.filter((version) => compare.includes(version.id)).slice(0, 3);
  const [exporting, setExporting] = useState<string | null>(null);
  // The same renderer as the agent's export_versions: real MP4s, one per version.
  const download = async () => {
    const ids = chosen.length ? chosen.map((version) => version.id) : [current.id];
    setExporting(t("Exporting…"));
    try {
      await exportVersionsAsVideo(ids);
      setExporting(null);
    } catch (error) {
      setExporting(t("Export failed: {reason}", { reason: error instanceof Error ? error.message : t("unknown error") }));
    }
  };
  return (
    <div data-testid="versions-bar" className="border-t border-border bg-bg px-2 py-1 text-[13px] text-fg">
      {set.versions.length > 1 && (
        <ul aria-label={t("Versions")}>
          {set.versions.map((version) => (
            <li key={version.id}>
              <button type="button" className={`flex min-h-11 w-full items-center gap-2 px-1 text-left ${version.id === set.currentId ? "font-semibold text-fg" : "text-fg-2 hover:text-fg"}`} aria-pressed={version.id === set.currentId} onClick={() => switchToVersion(version.id)}>
                <span className="min-w-0 flex-1 truncate">{version.name}</span>
                {version.id === set.mainId && version.name.toLowerCase() !== "main" && <span className="text-fg-muted">{t("main")}</span>}
                {version.id === set.currentId && <Check size={14} aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-1">
        <button type="button" className={ROW} onClick={() => forkOntoNewVersion("New hook")}><Plus size={14} aria-hidden />{t("New from this")}</button>
        <button type="button" className={`${ROW} ml-auto`} aria-expanded={more} aria-label={t("More for versions")} title={t("More for versions")} onClick={() => setMore((open) => !open)}><MoreHorizontal size={16} aria-hidden /></button>
      </div>
      {more && (
        <div className="flex flex-col items-start" role="group" aria-label={t("More for versions")}>
          <button type="button" className={ROW} onClick={() => window.dispatchEvent(new Event("cobble:variations"))}>{t("See all side by side")}</button>
          {set.versions.length > 1 && <><button type="button" className={ROW} onClick={() => versions.makeMainVersion(current.id)}>{t("Make main")}</button>
          <button type="button" className={ROW} onClick={() => setCompare(set.versions.slice(0, 3).map((version) => version.id))}>{t("Compare")}</button></>}
          <button type="button" className={ROW} aria-pressed={loop} onClick={() => setLoop((value) => !value)}>{loop ? t("Looping 3s") : t("Loop first 3s")}</button>
          <button type="button" className={ROW} disabled={exporting === t("Exporting…")} onClick={() => void download()}>{t("Export these")}</button>
        </div>
      )}
      {exporting && <span data-testid="versions-export-status">{exporting}</span>}
      {chosen.length > 1 && (
        <div data-testid="version-compare" className="mt-1 grid gap-2" style={{ gridTemplateColumns: `repeat(${chosen.length}, minmax(0, 1fr))` }}>
          {chosen.map((version) => (
            <div key={version.id} className="rounded bg-bg-1 p-1">
              <div className="font-medium">{version.name}</div>
              <div>{loop ? "0:00–0:03" : `${versionLength(version.edits)}s`}</div>
              <div>{version.edits.opening || t("No opening line")}</div>
              <ul>{versions.diffAgainstMain(version.id).map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
