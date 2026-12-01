import { useAgentActivity } from "../../stores/agent-activity-store";
import { useProjectStore } from "../../stores/project-store";
import { useVersions } from "../../stores/versions-store";

/** One line while the agent works, then what it did, with one undo. */
export function AgentStatus() {
  const activity = useAgentActivity();
  const request = activity.current ?? activity.last;
  if (!request) return null;
  const undo = () => {
    void useProjectStore.getState().undo();
    useVersions.getState().undoCurrent();
  };
  return (
    <div data-testid="agent-status" className="flex items-center gap-2 border-t border-border bg-bg px-2 py-1 text-[11px] text-fg">
      <span>{activity.current ? request.summary : request.state === "done" ? "Done." : "Could not finish."}</span>
      {!activity.current && <span className="min-w-0 flex-1 truncate text-fg-2">{request.summary}</span>}
      {activity.highlight.map((id) => <span key={id} data-highlight={id} className="text-accent">{id}</span>)}
      {!activity.current && <button type="button" onClick={undo}>Undo this request</button>}
    </div>
  );
}
