/** "Any ideas?" in Plan (prompt 26): the same ideas as Home, as cards under the reply that listed them. */
import { useT } from "@openreel/i18n/react";
import { usePanel } from "../../agent-bridge/agent-panel";
import { useBuddyChat } from "../../services/buddy/chat-extras";
import { useIdeas } from "../../services/buddy/ideas";
import { IdeaCard } from "./IdeaCard";

export function ChatIdeas({ runId }: { runId: string }) {
  const t = useT();
  const ids = useBuddyChat((state) => state.ideas[runId]);
  const ideas = useIdeas();
  const running = usePanel((state) => Boolean(state.running()));
  const shown = (ids ?? []).flatMap((id) => ideas.find((idea) => idea.id === id) ?? []);
  if (!shown.length) return null;
  return <ul className="cb-ideas-grid" aria-label={t("Ideas for you")} data-testid="chat-ideas">{shown.map((idea) => <IdeaCard key={idea.id} idea={idea} here disabled={running} />)}</ul>;
}
