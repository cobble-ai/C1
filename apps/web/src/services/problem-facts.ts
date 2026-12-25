/** What the report says about now: counts, formats, versions and states, read from the stores when it is opened. */
import { version as editorVersion } from "../../package.json";
import { usePanel } from "../agent-bridge/agent-panel";
import { bridgeVersion, getBridgeSnapshot } from "../agent-bridge/client";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { useUIStore } from "../stores/ui-store";
import { browserOf, clipGroups, type ReportFacts } from "./problem-report";
import { screenOf } from "./problem-recorder";

/** The hash in the name of the build's own script: which build this is, exactly. */
function buildHash(): string | undefined {
  for (const { src } of Array.from(document.scripts)) {
    const found = /\/assets\/[\w.]+-([\w-]{8})\.js(?:$|\?)/.exec(src)?.[1];
    if (found) return found;
  }
  return undefined;
}

export function gatherFacts(): ReportFacts {
  const { project, hasOpenProject } = useProjectStore.getState();
  const bridge = getBridgeSnapshot();
  const panel = usePanel.getState();
  const paired = bridge.status === "paired";
  const state = panel.cli?.state;
  const build = buildHash();
  return {
    now: Date.now(),
    screen: screenOf(window.location.hash),
    busy: [
      ...(useUIStore.getState().exportState.isExporting ? ["exporting" as const] : []),
      ...(panel.running() ? ["cobble" as const] : []),
      ...(Object.values(getSourceTranscriptStore().getState().entries).some((entry) => entry.status === "transcribing") ? ["transcribing" as const] : []),
    ],
    editor: editorVersion,
    ...(build ? { build } : {}),
    bridge: { state: !paired ? "off" : bridge.outdated ? "old" : "current", version: bridgeVersion() },
    claude: { state: paired && (state === "ready" || state === "signed-out" || state === "missing") ? state : "unknown", version: panel.cli?.kind === "codex" ? undefined : panel.cli?.version },
    ...browserOf(navigator),
    ...clipGroups(hasOpenProject ? project.mediaLibrary.items : []),
  };
}
