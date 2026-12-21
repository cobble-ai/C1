/**
 * The start of a new video on the Script screen (prompt 18): "What happened this week?" Most of the time a person
 * has something that happened, not an idea; Cobble finds the video in it. A big orange mic (the one orange action),
 * or type it in one line; quiet links: I already have an idea (straight to Format & hook, the idea as the angle),
 * paste a script, add clips. With no agent connected: connect, or write it yourself.
 */
import { useState, useSyncExternalStore } from "react";
import { ArrowUp } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { openInspirationTab } from "../../../video-plan/script-view-store";
import { AgentBridgeChip } from "../../../agent-bridge/AgentBridgeChip";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { dictationSupported } from "../../../video-plan/dictation";
import { goAddClips } from "../../../video-plan/journey-actions";
import { MicButton } from "./ScriptChat";
import { startWithIdea, tellStory } from "../../../video-plan/brief";
import { PasteScript } from "./PasteScript";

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
  const mic = ready && dictationSupported();
  const send = (words: string) => {
    if (!words.trim()) return;
    void (hasIdea ? startWithIdea(words) : tellStory(words)).then((sent) => { if (sent) setIdea(""); });
  };
  const ask = hasIdea ? t("What's the idea?") : t("What happened?");

  const links = (
    <p className="cb-s2-start-links">
      <button type="button" className="cb-link" data-testid="script-start-paste" onClick={() => setPaste(true)}>{t("Paste a script I wrote")}</button>
      <button type="button" className="cb-link" data-testid="script-start-clips" onClick={() => goAddClips(projectId)}>{t("I've filmed already: add clips")}</button>
      <button type="button" className="cb-link" data-testid="script-start-inspiration" onClick={() => openInspirationTab()}>{t("Study reels I like")}</button>
    </p>
  );

  return (
    <section className="cb-s2-start" data-testid="script-start" data-agent={ready || undefined}>
      <h1 className="cb-display">{ready ? (hasIdea ? t("What's the idea?") : t("What happened this week?")) : t("Write your script")}</h1>
      {ready ? (
        <>
          <p className="cb-s2-start-sub" data-testid="script-start-sub">{hasIdea ? t("Say it in a line. Cobble goes straight to formats and hooks.") : t("A DM, a bug, a win, a number. Anything. Cobble finds the video in it.")}</p>
          {mic && (
            <div className="cb-s2-start-mic">
              <MicButton big onText={send} />
              <p className="cb-s2-muted">{t("Tap and talk · tap again to stop")}</p>
            </div>
          )}
          <p className="cb-s2-or">{mic ? t("or type it") : t("Type it")}</p>
          <form className="cb-s2-start-type" onSubmit={(event) => { event.preventDefault(); send(idea); }}>
            <input data-testid="script-start-input" value={idea} disabled={running} placeholder={ask} aria-label={ask}
              onChange={(event) => setIdea(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
            <button type="submit" className="cb-send" data-testid="script-start-send" aria-label={t("Send")} disabled={!idea.trim() || running} {...(!mic ? { "data-main": true } : {})}><ArrowUp aria-hidden /></button>
          </form>
          <p className="cb-s2-start-links">
            <button type="button" className="cb-link" data-testid="script-start-idea" aria-pressed={hasIdea} onClick={() => setHasIdea((on) => !on)}>{hasIdea ? t("Something happened instead") : t("I already have an idea")}</button>
            <button type="button" className="cb-link" data-testid="script-write-myself" onClick={onWriteMyself}>{t("Write it yourself")}</button>
          </p>
          {links}
          <div className="cb-s2-start-status">
            <AgentBridgeChip />
          </div>
        </>
      ) : (
        <>
          <p className="cb-s2-start-sub">{t("Connect Claude Code to get help writing")}</p>
          <div className="cb-s2-start-connect" data-testid="script-connect"><AgentBridgeChip /></div>
          <button type="button" className="cb-s2-mainbtn cb-main" data-testid="script-write-myself" onClick={onWriteMyself}>{t("Write it yourself")}</button>
          {links}
        </>
      )}
      {paste && <PasteScript onClose={() => setPaste(false)} />}
    </section>
  );
}
