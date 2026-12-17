import { useEffect, useMemo } from "react";
import { GitCompare, History, MousePointerClick } from "lucide-react";
import { currentVersion } from "@openreel/core";
import { useVersions } from "../../../stores/versions-store";
import { rememberVersion } from "../../../agent-bridge/version-timeline";
import { Group, PanelHeader, PanelState } from "./ui";

/** Long decimals (5.0133333333333334s) read as noise; two places is enough. */
const tidyNumbers = (line: string) => line.replace(/\d+\.\d{3,}/g, (n) => String(Math.round(Number(n) * 100) / 100));

/** What a person sees with nothing selected: the cut they are on, and how it differs from main. */
export function CobbleVersionInspector() {
  const set = useVersions((state) => state.set);
  const diffAgainstMain = useVersions((state) => state.diffAgainstMain);
  const version = currentVersion(set);
  const isMain = version.id === set.mainId;
  // The cut in front is the open project; remember it so the comparison is of what is on screen.
  useEffect(() => { rememberVersion(); }, [version.id]);
  const lines = useMemo(() => (isMain ? [] : diffAgainstMain(version.id)), [isMain, version.id, diffAgainstMain, set]);
  const others = set.versions.length - 1;

  return (
    <div className="cb-panel h-full" data-testid="cobble-version-inspector">
      <PanelHeader title={version.name} subtitle={isMain ? "Main version" : "Version"} actions={others > 0 ? [<button key="side" type="button" className="cb-btn" onClick={() => window.dispatchEvent(new CustomEvent("cobble:variations"))}><GitCompare aria-hidden />Side by side</button>] : undefined} />
      <div className="cb-panel-body">
        <Group title="What differs" icon={History} testId="inspector-version-diff">
          {isMain
            ? <p className="cb-hint">{others > 0 ? "This is the main version. Switch to another version to see how it differs from this one." : "This is the only version. Ask an agent for variations to compare cuts here."}</p>
            : lines.length
              ? <ul className="flex flex-col gap-1 text-ui-sm">{lines.map((line) => <li key={line}>{tidyNumbers(line)}</li>)}</ul>
              : <p className="cb-hint">Nothing differs from the main version yet.</p>}
        </Group>
        <PanelState kind="empty" icon={MousePointerClick} title="Nothing selected" text="Click a clip, a caption or a motion graphic on the timeline to edit it here." />
      </div>
    </div>
  );
}
