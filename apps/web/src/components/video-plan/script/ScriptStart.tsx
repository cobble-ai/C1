/**
 * The start of a new video on the Script screen (prompt 17, "talk first"): one centred start before any line exists.
 * Tell me the idea, a big orange mic (the one orange action), or type it in one line; two quiet links. With no agent
 * connected: connect, or write it yourself.
 */
import { useState, useSyncExternalStore } from "react";
import { ArrowUp } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { AgentBridgeChip } from "../../../agent-bridge/AgentBridgeChip";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useProjectStore } from "../../../stores/project-store";
import { dictationSupported } from "../../../video-plan/dictation";
import { goAddClips } from "../../../video-plan/journey-actions";
import { MicButton } from "./ScriptChat";
import { PasteScript } from "./PasteScript";

export function ScriptStart({ onWriteMyself }: { onWriteMyself: () => void }) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const cli = usePanel((s) => s.cli);
  const running = usePanel((s) => Boolean(s.running()));
  const projectId = useProjectStore((s) => s.project.id);
  const [idea, setIdea] = useState("");
  const [paste, setPaste] = useState(false);
  const ready = bridge.status === "paired" && cli?.state === "ready";
  const mic = ready && dictationSupported();
  const send = (words: string) => { if (words.trim() && usePanel.getState().send(words.trim())) setIdea(""); };

  const links = (
    <p className="cb-s2-start-links">
      <button type="button" className="cb-link" data-testid="script-start-paste" onClick={() => setPaste(true)}>{t("Paste a script I wrote")}</button>
      <button type="button" className="cb-link" data-testid="script-start-clips" onClick={() => goAddClips(projectId)}>{t("I've filmed already: add clips")}</button>
    </p>
  );

  return (
    <section className="cb-s2-start" data-testid="script-start" data-agent={ready || undefined}>
      <h1 className="cb-display">{ready ? t("Tell me the idea") : t("Write your script")}</h1>
      {ready ? (
        <>
          <p className="cb-s2-start-sub">{t("Talk for 30 seconds. Messy is fine. Claude asks a few tiny questions, then writes the script and shot list.")}</p>
          {mic && (
            <div className="cb-s2-start-mic">
              <MicButton big onText={send} />
              <p className="cb-s2-muted">{t("Tap and talk · tap again to stop")}</p>
            </div>
          )}
          <p className="cb-s2-or">{mic ? t("or type it") : t("Type it")}</p>
          <form className="cb-s2-start-type" onSubmit={(event) => { event.preventDefault(); send(idea); }}>
            <input data-testid="script-start-input" value={idea} disabled={running} placeholder={t("What's this video about?")} aria-label={t("What's this video about?")}
              onChange={(event) => setIdea(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
            <button type="submit" className="cb-send" data-testid="script-start-send" aria-label={t("Send")} disabled={!idea.trim() || running} {...(!mic ? { "data-main": true } : {})}><ArrowUp aria-hidden /></button>
          </form>
          <p className="cb-s2-start-links"><button type="button" className="cb-link" data-testid="script-write-myself" onClick={onWriteMyself}>{t("Write it yourself")}</button></p>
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
