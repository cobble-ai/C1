/**
 * The start of a new video on the Script screen (prompt 18, made calmer after prompt 19): "What happened this week?"
 * and one chat box, like any chat. The mic and the send button sit inside the box (send is the one orange thing), with
 * the connection in its corner. Under it, chips for the other ways in: I already have an idea, Study reels I like,
 * Paste a script I wrote, add clips. An Instagram link typed or pasted into the box is named under it and opens in
 * the Inspiration tab when sent; a link on its own is not saved as the story. With no agent connected: connect, or
 * write it yourself.
 */
import { useState, useSyncExternalStore } from "react";
import { ArrowUp, Clapperboard, FileText, Lightbulb, Link2, Sparkles } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { findInstagramLinks } from "@openreel/agent-bridge/ig-links";
import { openInspirationTab } from "../../../video-plan/script-view-store";
import { AgentBridgeChip } from "../../../agent-bridge/AgentBridgeChip";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { goAddClips } from "../../../video-plan/journey-actions";
import { openInstagramLink } from "../../../services/instagram/install";
import { MicButton } from "./ScriptChat";
import { startWithIdea, tellStory } from "../../../video-plan/brief";
import { PasteScript } from "./PasteScript";

/** The message is only Instagram links (nothing else to tell Claude as the story). */
const onlyLinks = (text: string): boolean => findInstagramLinks(text).length > 0 && !text.replace(/https?:\/\/\S+|(^|\s)@[\w.]+/g, "").trim();

export function ScriptStart({ onWriteMyself }: { onWriteMyself: () => void }) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((s) => s.cli);
  const running = usePanel((s) => Boolean(s.running()));
  const projectId = useProjectStore((s) => s.project.id);
  const [idea, setIdea] = useState("");
  const [paste, setPaste] = useState(false);
  const [hasIdea, setHasIdea] = useState(false);
  const ready = bridge.status === "paired" && cli?.state === "ready";
  const link = !hasIdea && findInstagramLinks(idea).length > 0;

  const send = (words: string) => {
    const text = words.trim();
    if (!text) return;
    // A link on its own opens in the Inspiration tab; Claude hears about it, but it isn't the story.
    if (!hasIdea && onlyLinks(text)) {
      openInstagramLink(findInstagramLinks(text)[0].url);
      usePanel.getState().send(text);
      setIdea("");
      return;
    }
    void (hasIdea ? startWithIdea(text) : tellStory(text)).then((sent) => { if (sent) setIdea(""); });
  };
  const ask = hasIdea ? t("What's the idea?") : t("What happened?");

  const chips = (
    <div className="cb-s2-start-chips">
      {ready && (
        <button type="button" className="cb-s2-startchip" data-testid="script-start-idea" aria-pressed={hasIdea} onClick={() => setHasIdea((on) => !on)}>
          <Lightbulb aria-hidden />{hasIdea ? t("Something happened instead") : t("I already have an idea")}
        </button>
      )}
      <button type="button" className="cb-s2-startchip" data-testid="script-start-inspiration" onClick={() => openInspirationTab()}>
        <Sparkles aria-hidden />{t("Study reels I like")}
      </button>
      <button type="button" className="cb-s2-startchip" data-testid="script-start-paste" onClick={() => setPaste(true)}>
        <FileText aria-hidden />{t("Paste a script I wrote")}
      </button>
      <button type="button" className="cb-s2-startchip" data-testid="script-start-clips" onClick={() => goAddClips(projectId)}>
        <Clapperboard aria-hidden />{t("I've filmed already: add clips")}
      </button>
    </div>
  );

  return (
    <section className="cb-s2-start" data-testid="script-start" data-agent={ready || undefined}>
      <h1 className="cb-display">{ready ? (hasIdea ? t("What's the idea?") : t("What happened this week?")) : t("Write your script")}</h1>
      {ready ? (
        <>
          <p className="cb-s2-start-sub" data-testid="script-start-sub">{hasIdea ? t("Say it in a line. Cobble goes straight to formats and hooks.") : t("A DM, a bug, a win, a number. Anything. Cobble finds the video in it.")}</p>
          <form className="cb-s2-start-box" onSubmit={(event) => { event.preventDefault(); send(idea); }}>
            <textarea data-testid="script-start-input" value={idea} disabled={running} rows={3} aria-label={ask}
              placeholder={hasIdea ? t("e.g. why I stopped letting AI edit my videos") : t("e.g. a user DM'd me that export broke, or paste an Instagram link")}
              onChange={(event) => setIdea(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(idea); }
              }} />
            <div className="cb-s2-start-boxbar">
              <span className="cb-s2-start-conn"><AgentBridgeChip /></span>
              <MicButton onText={send} />
              <button type="submit" className="cb-s2-start-send" data-testid="script-start-send" aria-label={link ? t("Open the link") : t("Send")} disabled={!idea.trim() || running}><ArrowUp aria-hidden /></button>
            </div>
          </form>
          {link && (
            <p className="cb-s2-start-linkhint" data-testid="script-start-linkhint" role="status">
              <Link2 aria-hidden />{t("Instagram link. It opens next to your script, where you pick reels to study.")}
            </p>
          )}
          {chips}
          <p className="cb-s2-start-foot">
            {t("Your script and shot list build up as you chat.")}{" "}
            <button type="button" className="cb-link" data-testid="script-write-myself" onClick={onWriteMyself}>{t("Write it yourself")}</button>
          </p>
        </>
      ) : (
        <>
          <p className="cb-s2-start-sub">{t("Connect Claude Code to get help writing")}</p>
          <div className="cb-s2-start-connect" data-testid="script-connect"><AgentBridgeChip /></div>
          <button type="button" className="cb-s2-mainbtn cb-main" data-testid="script-write-myself" onClick={onWriteMyself}>{t("Write it yourself")}</button>
          {chips}
        </>
      )}
      {paste && <PasteScript onClose={() => setPaste(false)} />}
    </section>
  );
}
