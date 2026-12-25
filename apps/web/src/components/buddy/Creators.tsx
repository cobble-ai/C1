/** The creators a person saved (prompt 26, moved here in 28): add one, look now, and what the last looks found. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { useLanguage, useT } from "@openreel/i18n/react";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { bridgeBehind, usePanel } from "../../agent-bridge/agent-panel";
import { removeCreator, saveCreator, useBuddy } from "../../services/buddy/buddy-api";
import { checkAndThink, installBuddy } from "../../services/buddy/buddy-run";
import { betterText, dayName } from "../../services/buddy/sources";
import { RestartLine } from "../connection/ConnectionHelp";

function StatusLine() {
  const t = useT();
  const { locale } = useLanguage();
  const { status, doing, note } = useBuddy();
  const time = (at: number) => new Intl.DateTimeFormat(locale, { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(at);
  if (doing === "checking" || (status?.running && !doing)) return <p role="status" data-testid="buddy-status">{t("Looking at your creators' new reels…")}</p>;
  if (doing === "reading") return <p role="status" data-testid="buddy-status">{t("Reading a new reel on this computer…")}</p>;
  if (doing === "thinking") return <p role="status" data-testid="buddy-status">{t("Cobble is thinking of ideas…")}</p>;
  const day = status?.day;
  const stopped = day?.stopped;
  return (
    <>
      {stopped && <p role="status" data-stopped data-testid="buddy-stopped">{t(stopped.message)} {t("It looks again tomorrow.")}</p>}
      <details>
        <summary data-testid="buddy-status">{status?.lastRun ? t("Looked {when}", { when: time(status.lastRun.at) }) : t("Not looked yet")}</summary>
        <p data-testid="buddy-limits">{status && day && t("Today: {profiles} of {profileLimit} profile checks, {reels} of {reelLimit} reels.", { profiles: day.profileChecks, profileLimit: status.limits.profileChecks, reels: day.reelStudies, reelLimit: status.limits.reelStudies })}
          {!stopped && status?.waiting ? ` ${t("Waiting for Cobble to finish first.")}` : ""}</p>
      </details>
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

export function Creators() {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const running = usePanel((state) => Boolean(state.running()));
  const { creators, status, doing } = useBuddy();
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
    <div className="cb-creators">
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <input data-testid="buddy-creator-input" aria-label={t("Instagram profile link or @name")} placeholder={t("@name you like")} value={link} onChange={(event) => { setLink(event.target.value); setError(""); }} />
        <button type="submit" className="cb-tap" data-testid="buddy-creator-save" disabled={!link.trim()}>{t("Add")}</button>
      </form>
      {error && <p role="alert" className="cb-buddy-error" data-testid="buddy-error">{t(error)}</p>}
      {!creators.length && <p className="cb-knows-muted" data-testid="buddy-empty">{t("I'll watch for their new reels.")}</p>}
      <ul>
        {creators.map((creator) => (
          <li key={creator.handle} data-testid="buddy-creator" data-own title={creator.problem}>
            <span>@{creator.handle}{creator.own && <small>{t("You")}</small>}</span>
            <button type="button" className="cb-round" aria-label={t("Remove @{handle}", { handle: creator.handle })} title={t("Remove @{handle}", { handle: creator.handle })} onClick={() => void removeCreator(creator.handle)}><X aria-hidden /></button>
          </li>
        ))}
      </ul>
      {creators.length > 0 && (
        <div className="cb-creators-look">
          <div>{paired ? <StatusLine /> : <p>{t("I look when Claude is connected.")}</p>}</div>
          <button type="button" className="cb-tap" data-testid="buddy-check-now" disabled={!paired || behind || running || stopped || doing !== "" || status?.running} onClick={() => void check()}>{t("Look now")}</button>
        </div>
      )}
      {creators.length > 0 && <Found />}
      {behind && <RestartLine />}
    </div>
  );
}
