/**
 * Link cards inside the box (prompt 20, part 3): a pasted link gets a card the moment it is pasted, before anything
 * is sent. A profile: picture, @handle, followers, posts and the newest 5 thumbnails; Open profile shows it in the
 * Inspiration tab. A reel or post: thumbnail, @handle, likes (views only when signed in), how long ago, the first
 * caption line; Watch and study opens the reel view. TikTok and Shorts: Cobble can't open them yet. Every card has
 * Just send the link. Cards load through the bridge; with none, they say to connect first. Nothing is studied here.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link2, Loader2 } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { useInstagramStore } from "../../../stores/instagram-store";
import { compact, igReel, timeSince, type IgReel } from "../../../services/instagram/ig-api";
import type { PastedLink } from "../../../services/links/pasted-links";
import { IgImage } from "../../editor/IgImage";

const reelCache = new Map<string, Promise<IgReel>>();
function loadReel(url: string): Promise<IgReel> {
  let pending = reelCache.get(url);
  if (!pending) {
    pending = igReel(url);
    reelCache.set(url, pending);
    pending.catch(() => reelCache.delete(url));
  }
  return pending;
}

export interface LinkCardActions {
  onOpen: (link: PastedLink) => void;
  onPlain: () => void;
}

function Shell({ link, main, children, actions, first }: { link: PastedLink; main?: string; children: React.ReactNode; actions: LinkCardActions; first: boolean }) {
  const t = useT();
  return (
    <li className="cb-lc" data-testid="link-card" data-kind={link.kind}>
      {children}
      <span className="cb-lc-actions">
        {main && <button type="button" className={first ? "cb-lc-btn cb-main" : "cb-lc-btn"} data-solid={first || undefined} data-testid="link-card-open" onClick={() => actions.onOpen(link)}>{main}</button>}
        <button type="button" className="cb-lc-btn" data-quiet data-testid="link-card-plain" onClick={actions.onPlain}>{t("Just send the link")}</button>
      </span>
    </li>
  );
}

function ProfileCard({ link, actions, first }: { link: Extract<PastedLink, { kind: "ig-profile" }>; actions: LinkCardActions; first: boolean }) {
  const t = useT();
  const state = useInstagramStore((s) => s.profiles[link.handle]);
  useEffect(() => { if (!state) void useInstagramStore.getState().loadProfile(link.handle); }, [link.handle, state]);
  const profile = state?.profile;
  return (
    <Shell link={link} main={t("Open profile")} actions={actions} first={first}>
      <span className="cb-lc-media" data-round><IgImage url={profile?.pic} className="cb-lc-img" /></span>
      <span className="cb-lc-text">
        <b>@{link.handle}</b>
        {state?.loading && !profile ? <span className="cb-lc-meta"><Loader2 className="cb-spin" aria-hidden />{t("Opening the profile…")}</span>
          : state?.error ? <span className="cb-lc-meta" data-testid="link-card-problem">{state.error.message}</span>
          : profile ? (
            <>
              <span className="cb-lc-meta" data-testid="link-card-numbers">
                {[profile.followers !== null ? t("{n} followers", { n: compact(profile.followers) }) : "", profile.posts !== null ? t("{n} posts", { n: compact(profile.posts) }) : ""].filter(Boolean).join(" · ")}
              </span>
              <span className="cb-lc-strip" data-testid="link-card-strip">
                {profile.items.slice(0, 5).map((post) => <IgImage key={post.code} url={post.thumb} className="cb-lc-strip-img" />)}
              </span>
            </>
          ) : null}
      </span>
    </Shell>
  );
}

function ReelCard({ link, actions, first }: { link: Extract<PastedLink, { kind: "ig-reel" }>; actions: LinkCardActions; first: boolean }) {
  const t = useT();
  const [reel, setReel] = useState<IgReel | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    loadReel(link.url).then((loaded) => { if (live) setReel(loaded); }, (error: unknown) => { if (live) setProblem(error instanceof Error ? error.message : t("Instagram didn't answer.")); });
    return () => { live = false; };
  }, [link.url, t]);
  const numbers = reel ? [
    reel.views !== null && reel.signedIn ? t("{n} views", { n: compact(reel.views) }) : "",
    reel.likes !== null ? t("{n} likes", { n: compact(reel.likes) }) : "",
    reel.postedAt ? timeSince(reel.postedAt) : "",
  ].filter(Boolean).join(" · ") : "";
  return (
    <Shell link={link} main={t("Watch and study")} actions={actions} first={first}>
      <span className="cb-lc-media" data-tall><IgImage url={reel?.thumb} className="cb-lc-img" /></span>
      <span className="cb-lc-text">
        <b>{reel ? `@${reel.handle}` : t("Instagram reel")}</b>
        {problem ? <span className="cb-lc-meta" data-testid="link-card-problem">{problem}</span>
          : !reel ? <span className="cb-lc-meta"><Loader2 className="cb-spin" aria-hidden />{t("Opening the reel…")}</span>
          : (
            <>
              <span className="cb-lc-meta" data-testid="link-card-numbers">{numbers}</span>
              {reel.caption && <span className="cb-lc-caption">{reel.caption.split("\n")[0]}</span>}
            </>
          )}
      </span>
    </Shell>
  );
}

/** The cards for the links in the box, or the one line that says why they can't open. */
export function LinkCards({ links, actions }: { links: readonly PastedLink[]; actions: LinkCardActions }) {
  const t = useT();
  const bridge = useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  if (!links.length) return null;
  return (
    <ul className="cb-lcs" data-testid="link-cards">
      {links.map((link, index) => {
        const key = link.url;
        if (link.kind === "tiktok" || link.kind === "short") {
          return (
            <Shell key={key} link={link} actions={actions} first={false}>
              <span className="cb-lc-media" data-tall><Link2 aria-hidden /></span>
              <span className="cb-lc-text"><b>{link.kind === "tiktok" ? t("TikTok video") : t("YouTube Short")}</b><span className="cb-lc-meta" data-testid="link-card-problem">{t("Cobble can't open this link yet")}</span></span>
            </Shell>
          );
        }
        if (bridge.status !== "paired") {
          return (
            <Shell key={key} link={link} actions={actions} first={false}>
              <span className="cb-lc-media" data-tall><Link2 aria-hidden /></span>
              <span className="cb-lc-text"><b>{link.kind === "ig-profile" ? `@${link.handle}` : t("Instagram reel")}</b><span className="cb-lc-meta" data-testid="link-card-problem">{t("Connect Claude Code to open Instagram links")}</span></span>
            </Shell>
          );
        }
        if (link.kind === "ig-profile") return <ProfileCard key={key} link={link} actions={actions} first={index === 0} />;
        if (link.kind === "ig-reel") return <ReelCard key={key} link={link} actions={actions} first={index === 0} />;
        return null;
      })}
    </ul>
  );
}
