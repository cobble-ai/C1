import { useEffect, useSyncExternalStore } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { AgentBridgeChip } from "../../../agent-bridge/AgentBridgeChip";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, startAgentBridge, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { SCRIPT_OPENING_QUESTION } from "../../../video-plan/script-context";
import { useScriptUi, type ScriptChoice } from "../../../video-plan/script-store";
import { AgentPanel } from "../../editor/AgentPanel";

/** Send words as the person's next message, now or as soon as the agent has finished what it is doing. */
function sendWhenFree(words: string): void {
  if (usePanel.getState().send(words)) return;
  const stop = usePanel.subscribe((state) => {
    if (state.running()) return;
    stop();
    usePanel.getState().send(words);
  });
}

function Choice({ choice }: { choice: ScriptChoice }) {
  const t = useT();
  const running = usePanel((s) => Boolean(s.running()));
  const answered = choice.answered !== undefined;
  return (
    <li className="cb-script-choice" data-testid="script-choice" data-answered={answered || undefined}>
      <p>{choice.question}</p>
      <div className="opts" role="group" aria-label={choice.question}>
        {choice.options.map((option) => (
          <button
            key={option}
            type="button"
            data-testid="script-choice-option"
            data-picked={choice.answered === option || undefined}
            disabled={answered || running}
            onClick={() => { useScriptUi.getState().answerChoice(choice.id, option); sendWhenFree(option); }}
          >
            {option}
          </button>
        ))}
      </div>
      {!answered && <p className="or">{t("Or type your own below.")}</p>}
    </li>
  );
}

/**
 * The chat beside the script: the editor's own agent panel, the same chat for this project, in a script context. Open
 * questions with buttons sit under the conversation. With no agent connected it is one line and the connect action.
 */
export function ScriptChat({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const projectId = useProjectStore((s) => s.project.id);
  const choices = useScriptUi((s) => s.choices);
  const mine = choices.filter((c) => c.projectId === projectId);
  const paired = bridge.status === "paired";
  // One user of the connection for as long as the screen is open. The panel and the connect chip each hold one too,
  // and swapping one for the other (when the agent pairs) must never let the count reach zero and drop the socket.
  useEffect(() => startAgentBridge(), []);

  // Answering by typing closes the open question.
  useEffect(() => usePanel.subscribe((state, previous) => {
    if (state.cards.length > previous.cards.length) {
      const prompt = state.cards.at(-1)?.prompt ?? "";
      const ui = useScriptUi.getState();
      for (const c of ui.choices) if (c.answered === undefined && c.projectId === projectId) ui.answerChoice(c.id, prompt);
    }
  }), [projectId]);

  if (!open) {
    return (
      <div className="cb-script-card cb-script-rail">
        <button type="button" className="cb-script-btn" data-testid="script-chat-toggle" aria-label={t("Open the chat")} aria-expanded={false} onClick={onToggle}><PanelLeftOpen aria-hidden /></button>
      </div>
    );
  }
  return (
    <section className="cb-script-card" aria-label={t("Chat")} data-testid="script-chat">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 6px 0 14px" }}>
        <h2 style={{ padding: 0 }}>{t("Write with your agent")}</h2>
        <button type="button" className="cb-script-btn" data-testid="script-chat-toggle" aria-label={t("Close the chat")} aria-expanded onClick={onToggle}><PanelLeftClose aria-hidden /></button>
      </div>
      {!paired ? (
        <div className="cb-script-connect" data-testid="script-connect">
          <p>{t("Connect your agent to write with Cobble")}</p>
          <AgentBridgeChip />
          <p className="cb-script-ok">{t("You can write the script by hand without it.")}</p>
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0 }}>
          <AgentPanel
            placeholder={t("Say what the video is about")}
            emptyState={<p className="cb-script-empty-q" data-testid="script-opening-question">{t(SCRIPT_OPENING_QUESTION)}</p>}
            after={mine.length ? <ul className="cb-script-choices" style={{ listStyle: "none", padding: 0 }}>{mine.map((choice) => <Choice key={choice.id} choice={choice} />)}</ul> : null}
          />
        </div>
      )}
    </section>
  );
}
