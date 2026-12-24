/**
 * Home's part of the ideas buddy (prompt 26): "Ideas for you" (at most 3 cards), and under it what the buddy is doing,
 * today's count, the creators the person saved and what the last checks found. The nudge is its own line up by the
 * greeting. With nothing real to say, both are quiet.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { useLanguage, useT } from "@openreel/i18n/react";
import { BUDDY_LIMITS } from "@openreel/agent-bridge/buddy-types";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { bridgeBehind, usePanel } from "../../agent-bridge/agent-panel";
import { allExports } from "../../services/journey";
import { useJourneys } from "../../video-plan/stage-facts";
import { removeCreator, saveCreator, useBuddy } from "../../services/buddy/buddy-api";
import { checkAndThink, installBuddy } from "../../services/buddy/buddy-run";
import { useIdeas, waitingIdeas } from "../../services/buddy/ideas";
import { nudgeFor, readNudge, writeNudge, type Nudge } from "../../services/buddy/nudge";
import { betterText, dayName, nudgeText } from "../../services/buddy/sources";
import { lastVideoMade } from "../../services/buddy/knows";
import { IdeaCard } from "./IdeaCard";
import "./buddy.css";

/** One line, like a friend's text. */
export function NudgeLine({ now }: { now: number }) {
  const t = useT();
  const reels = useBuddy((state) => state.reels);
  const journeys = useJourneys();
  const [nudge, setNudge] = useState<Nudge | null>(null);
  useEffect(() => {
    const kept = readNudge();
    const next = nudgeFor({ now, reels, lastVideo: allExports().length ? lastVideoMade() : undefined, state: kept });
    if (next.state !== kept) writeNudge(next.state);
    setNudge(next.nudge);
  }, [now, reels, journeys]);
  if (!nudge) return null;
  return (
    <div className="cb-nudge" data-testid="home-nudge" data-kind={nudge.kind}>
      <p>{nudgeText(nudge, t)}</p>
      <button type="button" className="cb-bd-x" aria-label={t("Close this line")} title={t("Close this line")} onClick={() => { writeNudge({ ...readNudge(), closed: true }); setNudge(null); }}><X aria-hidden /></button>
    </div>
  );
}

function StatusLine() {
  const t = useT();
  const { locale } = useLanguage();
  const { status, doing, note } = useBuddy();
  const time = (at: number) => new Intl.DateTimeFormat(locale, { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(at);
  if (doing === "checking" || (status?.running && !doing)) return <p role="status" data-testid="buddy-status">{t("Looking at your creators' new reels…")}</p>;
  if (doing === "reading") return <p role="status" data-testid="buddy-status">{t("Reading a new reel on this computer…")}</p>;
  if (doing === "thinking") return <p role="status" data-testid="buddy-status">{t("Claude is thinking of ideas…")}</p>;
  const day = status?.day;
  const stopped = day?.stopped;
  return (
    <>
      {stopped && <p role="status" data-stopped data-testid="buddy-stopped">{t(stopped.message)} {t("It looks again tomorrow.")}</p>}
      <p data-testid="buddy-status">
        {status?.lastRun ? t("Checked {when}.", { when: time(status.lastRun.at) }) : t("Not checked yet.")}{" "}
        {day && t("Today: {profiles} of {profileLimit} profile checks, {reels} of {reelLimit} reels.", { profiles: day.profileChecks, profileLimit: BUDDY_LIMITS.profileChecks, reels: day.reelStudies, reelLimit: BUDDY_LIMITS.reelStudies })}
        {!stopped && status?.waiting ? ` ${t("Waiting for Claude to finish first.")}` : ""}
      </p>
      {!stopped && status?.lastRun?.note && <p>{t(status.lastRun.note)}</p>}
      {note && <p role="status">{t(note)}</p>}
    </>
  );
}

function Found() {
  const t = useT();
  const { locale } = useLanguage();
  const reels = useBuddy((state) => state.reels);
  const found = reels.filter((reel) => reel.fresh).sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0)).slice(0, 6);
  if (!found.length) return null;
  return (
    <details data-testid="buddy-found">
      <summary>{found.length === 1 ? t("1 new reel") : t("{count} new reels", { count: found.length })}</summary>
      <ul className="cb-buddy-found">
        {found.map((reel) => (
          <li key={reel.code} data-testid="buddy-reel">
            <a href={reel.url} target="_blank" rel="noopener noreferrer">{`@${reel.handle}${reel.postedAt ? ` · ${dayName(reel.postedAt, Date.now(), locale)}` : ""}`}</a>{" "}
            <span data-testid="buddy-better">{betterText(reel, reels, t)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function HomeIdeas() {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const running = usePanel((state) => Boolean(state.running()));
  const { creators, status, doing } = useBuddy();
  const ideas = waitingIdeas(useIdeas());
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  useEffect(() => installBuddy(), []);
  const paired = bridge.status === "paired";
  const behind = paired && bridgeBehind();
  const stopped = Boolean(status?.day.stopped);
  const save = async () => {
    const problem = await saveCreator(link);
    setError(problem ?? "");
    if (!problem) setLink("");
  };
  const check = async () => {
    setError("");
    try { await checkAndThink(); } catch (reason) { setError(reason instanceof Error ? reason.message : "That did not work. Try again."); }
  };
  return (
    <section className="cb-ideas" aria-labelledby="home-ideas" data-testid="home-ideas">
      <h2 id="home-ideas">{t("Ideas for you")}</h2>
      {ideas.length > 0 && <ul className="cb-ideas-grid">{ideas.map((idea) => <IdeaCard key={idea.id} idea={idea} />)}</ul>}
      <div className="cb-buddy">
        {!creators.length && <p data-testid="buddy-empty">{t("Save a creator you like. Cobble looks for their new reels, and leaves an idea here when there's a good one.")}</p>}
        {creators.length > 0 && (
          <>
            <ul className="cb-buddy-creators" aria-label={t("Creators you saved")}>
              {creators.map((creator) => (
                <li key={creator.handle} data-testid="buddy-creator" title={creator.problem}>
                  @{creator.handle}
                  <button type="button" className="cb-bd-x" aria-label={t("Remove @{handle}", { handle: creator.handle })} onClick={() => void removeCreator(creator.handle)}><X aria-hidden /></button>
                </li>
              ))}
            </ul>
            {paired ? <StatusLine /> : <p>{t("Cobble looks for new reels when its bridge is running.")}</p>}
            <Found />
          </>
        )}
        <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <input data-testid="buddy-creator-input" aria-label={t("Instagram profile link or @name")} placeholder={t("Instagram profile link or @name")} value={link} onChange={(event) => { setLink(event.target.value); setError(""); }} />
          <button type="submit" className="cb-btn" data-testid="buddy-creator-save" disabled={!link.trim()}>{t("Save creator")}</button>
          {creators.length > 0 && <button type="button" className="cb-btn" data-testid="buddy-check-now" disabled={!paired || behind || running || stopped || doing !== "" || status?.running} onClick={() => void check()}>{t("Check now")}</button>}
        </form>
        {behind && <p>{t("Cobble was updated, so its bridge needs a restart before it can look.")}</p>}
        {error && <p role="alert" className="cb-buddy-error" data-testid="buddy-error">{t(error)}</p>}
      </div>
    </section>
  );
}
