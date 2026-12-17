import { Undo2 } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useAgentActivity } from "../../stores/agent-activity-store";
import { useProjectStore } from "../../stores/project-store";
import { useVersions } from "../../stores/versions-store";

/** One line in plain words while the agent works, then what it did, with one undo. */
export function AgentStatus() {
  const t = useT();
  const activity = useAgentActivity();
  const set = useVersions((state) => state.set);
  const request = activity.current ?? activity.last;
  if (!request) return null;
  const undo = () => {
    void useProjectStore.getState().undo();
  };
  // Work on a version that is not on screen is named. Its undo is not this screen's undo.
  const onScreen = request.versionId === set.currentId;
  const name = onScreen ? "" : set.versions.find((version) => version.id === request.versionId)?.name ?? "";
  const busy = Object.keys(activity.working).filter((id) => id !== set.currentId).length;
  return (
    <div data-testid="agent-status" role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-bg px-2 py-1 text-[11px] text-fg">
      <span className="min-w-0 flex-1 truncate" title={request.reason}>
        {name && <span className="text-fg-2">{name}: </span>}
        {request.summary}{request.state === "running" ? "…" : request.reason ? ` — ${request.reason}` : "."}
        {busy > 1 && <span className="text-fg-2"> {t("{count} variations in progress.", { count: busy })}</span>}
      </span>
      {!activity.current && onScreen && (
        <button type="button" className="cb-btn" data-testid="agent-undo-request" onClick={undo}>
          <Undo2 aria-hidden />{t("Undo this request")}
        </button>
      )}
      <label className="flex cursor-pointer items-center gap-1 text-fg-2" title={t("Show the agent's cursor and slide clips to where it puts them")}>
        <input type="checkbox" data-testid="agent-animations" className="accent-[var(--accent)]" checked={activity.animate} onChange={(event) => activity.setAnimate(event.target.checked)} />
        {t("Show the agent's cursor")}
      </label>
    </div>
  );
}
