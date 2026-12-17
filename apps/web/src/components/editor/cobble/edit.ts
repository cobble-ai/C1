import { toast } from "../../../stores/notification-store";
import { useVersions } from "../../../stores/versions-store";

/**
 * Every Cobble control changes the project by calling the same handler an
 * agent's tool call reaches (agent-bridge/session.ts). So a control and its
 * tool cannot drift apart: whatever the inspector can do, an agent can do with
 * the tool of the same name, and both are checked by the same "Done / Not done".
 */
export const CONTROL_TOOLS = {
  trim: "edit_trim",
  speed: "edit_speed",
  volume: "edit_volume",
  fades: "edit_fades",
  captions: "edit_captions",
  overlay: "edit_code_overlay",
  removeOverlay: "remove_code_overlay",
  playRange: "play_range",
  diff: "diff_versions",
} as const;

export interface EditOutcome {
  ok: boolean;
  text: string;
}

/** Run a tool the way an agent would, for the version on screen. Says what went wrong in plain words. */
export async function runControl(tool: string, args: Record<string, unknown>, failure = "That change was not made."): Promise<EditOutcome> {
  const { handleTool } = await import("../../../agent-bridge/session");
  // With variations about, an edit has to say which version it is for. Here it is the one in front.
  const set = useVersions.getState().set;
  const versionId = set.versions.some((version) => version.brief) ? set.currentId : undefined;
  const result = await handleTool(tool, versionId ? { versionId, ...args } : args);
  const ok = !result.isError && !/^(Not done|Can't tell)/.test(result.text);
  if (!ok) toast.error(failure, result.text.replace(/^(Not done|Can't tell)\.?\s*/, ""));
  return { ok, text: result.text };
}
