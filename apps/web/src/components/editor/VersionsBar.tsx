import { useState } from "react";
import { currentVersion, versionLength } from "@openreel/core";
import { useVersions } from "../../stores/versions-store";
import { forkOntoNewVersion, switchToVersion } from "../../agent-bridge/version-timeline";
import { exportVersionsAsVideo } from "../../agent-bridge/export-mp4";

/** Switch, compare, and export cuts. Playback of the openings shares one clock. */
export function VersionsBar() {
  const versions = useVersions();
  const set = versions.set;
  const current = currentVersion(set);
  const [compare, setCompare] = useState<string[]>([]);
  const [loop, setLoop] = useState(false);
  const chosen = set.versions.filter((version) => compare.includes(version.id)).slice(0, 3);
  const [exporting, setExporting] = useState<string | null>(null);
  // The same renderer as the agent's export_versions: real MP4s, one per version.
  const download = async () => {
    const ids = chosen.length ? chosen.map((version) => version.id) : [current.id];
    setExporting("Exporting…");
    try {
      await exportVersionsAsVideo(ids);
      setExporting(null);
    } catch (error) {
      setExporting(`Export failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  };
  return (
    <div data-testid="versions-bar" className="border-t border-border bg-bg px-2 py-1 text-[11px] text-fg">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="font-medium" onClick={() => window.dispatchEvent(new Event("cobble:variations"))}>See all side by side</button>
        {set.versions.map((version) => (
          <button key={version.id} type="button" className={version.id === set.currentId ? "text-accent" : "text-fg-2"} onClick={() => switchToVersion(version.id)}>
            {version.name}{version.id === set.mainId ? " · main" : ""}
          </button>
        ))}
        <button type="button" onClick={() => forkOntoNewVersion("New hook")}>New from this</button>
        <button type="button" onClick={() => versions.makeMainVersion(current.id)}>Make main</button>
        <button type="button" onClick={() => setCompare(set.versions.slice(0, 3).map((version) => version.id))}>Compare</button>
        <button type="button" onClick={() => setLoop((value) => !value)}>{loop ? "Looping 3s" : "Loop first 3s"}</button>
        <button type="button" disabled={exporting === "Exporting…"} onClick={() => void download()}>Export these</button>
        {exporting && <span data-testid="versions-export-status">{exporting}</span>}
      </div>
      {chosen.length > 1 && (
        <div data-testid="version-compare" className="mt-1 grid gap-2" style={{ gridTemplateColumns: `repeat(${chosen.length}, minmax(0, 1fr))` }}>
          {chosen.map((version) => (
            <div key={version.id} className="rounded bg-bg-1 p-1">
              <div className="font-medium">{version.name}</div>
              <div>{loop ? "0:00–0:03" : `${versionLength(version.edits)}s`}</div>
              <div>{version.edits.opening || "No opening line"}</div>
              <ul>{versions.diffAgainstMain(version.id).map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
