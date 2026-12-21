/**
 * The start of a new video on the Script screen (prompt 20, part 1). Top to bottom, centred: "What happened this
 * week?", one line, the box (the same one the chat uses: +, the style pill, the mic, send), three chips (I already
 * have an idea · Study reels I like · I've filmed already) and "or write it yourself →" on its own line. The box
 * takes a pasted script, a reel link or dropped files too. With no agent connected the box still takes a script;
 * talking it through waits for Claude Code (its status sits in the header).
 */
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Clapperboard, Lightbulb, Sparkles } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { findInstagramLinks } from "@openreel/agent-bridge/ig-links";
import { focusInspirationPaste } from "../../../video-plan/script-view-store";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { goAddClips } from "../../../video-plan/journey-actions";
import { openInstagramLink } from "../../../services/instagram/install";
import { startWithIdea, tellStory } from "../../../video-plan/brief";
import { PlanBox } from "./PlanBox";

/** The message is only Instagram links (nothing else to tell Claude as the story). */
export const onlyLinks = (text: string): boolean => findInstagramLinks(text).length > 0 && !text.replace(/https?:\/\/\S+|(^|\s)@[\w.]+/g, "").trim();

export interface ScriptStartProps {
  onWriteMyself: () => void;
  /** Inside the box: the script bar and link cards (parts 2 and 3). */
  inside?: (text: string, setText: (text: string) => void) => ReactNode;
  pill?: ReactNode;
  at?: (text: string, setText: (text: string) => void, input: HTMLTextAreaElement | null) => ReactNode;
}

export function ScriptStart({ onWriteMyself, inside, pill, at }: ScriptStartProps) {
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
      <p className="cb-s2-start-sub" data-testid="script-start-sub">{hasIdea ? t("Say it in a line. Cobble goes straight to formats and hooks.") : t("A DM, a bug, a win, a number. Or paste a script you wrote.")}</p>
      <PlanBox
        variant="start"
        testId="script-start-box"
        label={ask}
        placeholder={hasIdea ? t("e.g. why I stopped letting AI edit my videos") : t("What happened? Or paste a script, a reel link, or drop files")}
        inside={inside}
        pill={pill}
        at={at}
        onSend={async ({ text, attachments, context }) => {
          if (!ready) { setWaiting(true); return false; }
          setWaiting(false);
          // A link on its own opens in the Inspiration tab; Claude hears about it, but it isn't the story.
          if (!hasIdea && !attachments.length && onlyLinks(text)) {
            openInstagramLink(findInstagramLinks(text)[0].url);
            return usePanel.getState().send(text);
          }
          return hasIdea ? startWithIdea(text, { context, attachments }) : tellStory(text, { context, attachments });
        }}
      />
      {waiting && !ready && <p className="cb-s2-start-wait" role="status" data-testid="script-start-wait">{t("Connect Claude Code (top right) to talk it through. A pasted script works without it.")}</p>}
      <div className="cb-s2-start-chips">
        <button type="button" className="cb-s2-startchip" data-testid="script-start-idea" aria-pressed={hasIdea} onClick={() => setHasIdea((on) => !on)}>
          <Lightbulb aria-hidden />{hasIdea ? t("Something happened instead") : t("I already have an idea")}
        </button>
        <button type="button" className="cb-s2-startchip" data-testid="script-start-inspiration" onClick={() => focusInspirationPaste()}>
          <Sparkles aria-hidden />{t("Study reels I like")}
        </button>
        <button type="button" className="cb-s2-startchip" data-testid="script-start-clips" onClick={() => goAddClips(projectId)}>
          <Clapperboard aria-hidden />{t("I've filmed already")}
        </button>
      </div>
      <button type="button" className="cb-link cb-s2-start-write" data-testid="script-write-myself" onClick={onWriteMyself}>{t("or write it yourself →")}</button>
    </section>
  );
}
