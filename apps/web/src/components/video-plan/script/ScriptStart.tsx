/**
 * The start of a new video on the Script screen (prompt 20, part 1). Top to bottom, centred: "What happened this
 * week?", Cobble on the edge of the box, the box (the same one the chat uses: +, the style pill, the mic, send), three chips (I already
 * have an idea · Study reels I like · I've filmed it), "Write it myself" and the last video (prompt 21), each on its own line. The box
 * takes a pasted script, a reel link or dropped files too. With no agent connected the box still takes a script;
 * talking it through waits for Claude Code (its status sits in the header).
 */
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Clapperboard, Lightbulb, Sparkles } from "lucide-react";
import { notReadyWords } from "../../../services/plain-errors";
import { useT } from "@openreel/i18n/react";
import { findInstagramLinks } from "@openreel/agent-bridge/ig-links";
import { focusInspirationPaste } from "../../../video-plan/script-view-store";
import { pairingAgain, usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { goAddClips } from "../../../video-plan/journey-actions";
import { openInstagramLink } from "../../../services/instagram/install";
import { startWithIdea, tellStory } from "../../../video-plan/brief";
import { Cobble } from "../../brand/Cobble";
import { LastVideo } from "./LastVideo";
import { PlanBox } from "./PlanBox";

/** The message is only Instagram links (nothing else to tell Claude as the story). */
export const onlyLinks = (text: string): boolean => findInstagramLinks(text).length > 0 && !text.replace(/https?:\/\/\S+|(^|\s)@[\w.]+/g, "").trim();

export interface ScriptStartProps {
  onWriteMyself: () => void;
  pill?: ReactNode;
}

export function ScriptStart({ onWriteMyself, pill }: ScriptStartProps) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((s) => s.cli);
  const projectId = useProjectStore((s) => s.project.id);
  const [hasIdea, setHasIdea] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const ready = bridge.status === "paired" && cli?.state === "ready";
  const ask = hasIdea ? t("What's the idea?") : t("What happened?");

  return (
    <section className="cb-s2-start" data-testid="script-start" data-agent={ready || undefined}>
      <h1 className="cb-display">{hasIdea ? t("What's the idea?") : t("What happened this week?")}</h1>
      <span className="cb-s2-start-perch"><Cobble size={84} place="plan-start" here={{ asking: ready }} /></span>
      <PlanBox
        variant="start"
        testId="script-start-box"
        label={ask}
        placeholder={hasIdea ? t("e.g. why I stopped letting AI edit my videos") : t("A bug, a win, a script, a reel link…")}
        pill={pill}
        onSend={async ({ text, attachments, context, plain }) => {
          if (!ready && !pairingAgain() && !(bridge.status === "paired" && (!cli || cli.state === "checking"))) { setWaiting(true); return false; }
          setWaiting(false);
          // A link on its own is not the story: sent as text ("Just send the link"), or opened in the Inspiration tab.
          if (!hasIdea && !attachments.length && onlyLinks(text)) {
            if (plain) return usePanel.getState().send(text);
            openInstagramLink(findInstagramLinks(text)[0].url);
            return usePanel.getState().send(text);
          }
          return hasIdea ? startWithIdea(text, { context, attachments }) : tellStory(text, { context, attachments });
        }}
      />
      {waiting && !ready && <p className="cb-s2-start-wait" role="status" data-testid="script-start-wait">{bridge.status === "offline" || bridge.status === "connecting" ? t("I'm asleep. Connect Claude, or paste a script you wrote.") : notReadyWords({ status: bridge.status, cli })}</p>}
      <div className="cb-s2-start-chips">
        <button type="button" className="cb-s2-startchip" data-testid="script-start-idea" aria-pressed={hasIdea} onClick={() => setHasIdea((on) => !on)}>
          <Lightbulb aria-hidden />{hasIdea ? t("Something happened instead") : t("I have an idea")}
        </button>
        <button type="button" className="cb-s2-startchip" data-testid="script-start-inspiration" onClick={() => focusInspirationPaste()}>
          <Sparkles aria-hidden />{t("Study a reel")}
        </button>
        <button type="button" className="cb-s2-startchip" data-testid="script-start-clips" onClick={() => goAddClips(projectId)}>
          <Clapperboard aria-hidden />{t("I've filmed it")}
        </button>
      </div>
      <button type="button" className="cb-link cb-s2-start-write" data-testid="script-write-myself" onClick={onWriteMyself}>{t("Write it myself")}</button>
      <LastVideo projectId={projectId} />
    </section>
  );
}
