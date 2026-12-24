/**
 * The script dock's Inspiration tab (prompt 19, part 2): Instagram links the person pastes, opened through their own
 * bridge. A profile shows its header and a 9:16 grid of its newest reels; a reel plays from the downloaded copy with
 * "Use as inspiration" (the one orange action) and "Not this one". Ticked reels go to "Study 3 reels", which hands
 * the codes to the study pipeline as a `cobble:ig-study` event. Thumbnails always come through the bridge.
 */
import { isSaved, removeCreator, saveCreator, useBuddy } from "../../../services/buddy/buddy-api";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink, Eye, Heart, Loader2, MessageCircle } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { profileUrl, reelUrl } from "@openreel/agent-bridge/ig-links";
import { AgentBridgeChip } from "../../../agent-bridge/AgentBridgeChip";
import { getBridgeSnapshot, subscribeBridge } from "../../../agent-bridge/client";
import { compact, igAvailable, igToolInstall, igToolStatus, timeSince, type IgPost, type IgToolStatus } from "../../../services/instagram/ig-api";
import { sortedItems, useInstagramStore, type IgSort } from "../../../stores/instagram-store";
import { usualComparison, type Usual } from "../../../services/instagram/usual";
import { useInspirationStore } from "../../../stores/inspiration-store";
import { IgImage } from "../../editor/IgImage";
import { StudiedReelCard, stepWords } from "../../editor/StudiedReelCard";
import "./script-ig.css";

/** The event the study pipeline listens for. */
export const IG_STUDY_EVENT = "cobble:ig-study";

function study(codes: string[]): void {
  if (codes.length) window.dispatchEvent(new CustomEvent(IG_STUDY_EVENT, { detail: { codes } }));
}

const studyable = (post: Pick<IgPost, "kind">) => post.kind === "reel" || post.kind === "video";

function PasteField() {
  const t = useT();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const open = (value: string) => {
    if (!value.trim()) return;
    const link = useInstagramStore.getState().openLink(value);
    if (!link) setError(t("That isn't an Instagram reel, post or profile link."));
    else { setError(""); setText(""); }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); open(text); };
  return (
    <form className="cb-ig-paste" onSubmit={submit}>
      <label className="cb-ig-label" htmlFor="cb-ig-paste">{t("Paste an Instagram profile or reel link")}</label>
      <div className="cb-ig-paste-row">
        <input id="cb-ig-paste" className="cb-ig-input" data-testid="ig-paste" value={text} placeholder={t("instagram.com/name")} aria-invalid={error ? true : undefined}
          onChange={(event) => { setText(event.target.value); setError(""); }}
          onPaste={(event) => { const pasted = event.clipboardData.getData("text"); if (pasted) { event.preventDefault(); setText(pasted); open(pasted); } }} />
        <button type="submit" className="cb-ig-btn" disabled={!text.trim()}>{t("Open")}</button>
      </div>
      {error && <p className="cb-ig-error" role="alert" data-testid="ig-paste-error">{error}</p>}
    </form>
  );
}

function Tile({ post, handle, ticked }: { post: IgPost; handle: string; ticked: boolean }) {
  const t = useT();
  const canStudy = studyable(post);
  const body = (
    <>
      <span className="cb-ig-frame"><IgImage url={post.thumb} className="cb-ig-thumb" /></span>
      <span className="cb-ig-meta">
        {post.views !== null && <span className="cb-ig-num" title={t("{count} views", { count: compact(post.views) })}><Eye aria-hidden />{compact(post.views)}</span>}
        {post.likes !== null && <span className="cb-ig-num" data-testid="ig-tile-likes" title={t("{count} likes", { count: compact(post.likes) })}><Heart aria-hidden />{compact(post.likes)}</span>}
        {post.postedAt !== null && <span className="cb-ig-when">{timeSince(post.postedAt)}</span>}
      </span>
      {post.caption && <span className="cb-ig-cap" title={post.caption}>{post.caption}</span>}
    </>
  );
  return (
    <li className="cb-ig-tile" data-testid="ig-tile" data-code={post.code} data-kind={post.kind} data-ticked={ticked || undefined}>
      {canStudy ? (
        <button type="button" className="cb-ig-open" aria-label={t("Watch this reel")} onClick={() => void useInstagramStore.getState().openReel(post.code, handle)}>{body}</button>
      ) : (
        <a className="cb-ig-open" data-still href={post.url} target="_blank" rel="noopener noreferrer" aria-label={t("Open this post on Instagram")}>{body}</a>
      )}
      {canStudy && (
        <label className="cb-ig-tick" title={t("Pick this reel")}>
          <input type="checkbox" data-testid="ig-tick" aria-label={t("Pick this reel")} checked={ticked} onChange={() => useInstagramStore.getState().tick(post.code)} />
        </label>
      )}
    </li>
  );
}

/** Save a studied profile (prompt 26): Cobble then looks for their new reels by itself. */
function SaveCreator({ handle, name }: { handle: string; name: string }) {
  const t = useT();
  const saved = useBuddy((s) => isSaved(handle, s.creators));
  const [error, setError] = useState("");
  return (
    <>
      <button type="button" className="cb-ig-btn" data-testid="ig-save-creator" aria-pressed={saved}
        onClick={() => void (saved ? removeCreator(handle) : saveCreator(`@${handle}`, name).then((problem) => setError(problem ?? "")))}>
        {saved ? t("Saved") : t("Save creator")}
      </button>
      {error && <p className="cb-ig-error" role="alert">{t(error)}</p>}
    </>
  );
}

function ProfileView({ handle }: { handle: string }) {
  const t = useT();
  const state = useInstagramStore((s) => s.profiles[handle]);
  const sort = useInstagramStore((s) => s.sort);
  const ticked = useInstagramStore((s) => s.ticked);
  const profile = state?.profile;
  const items = state?.items ?? [];
  const hasViews = items.some((item) => item.views !== null);
  const hasLikes = items.some((item) => item.likes !== null);
  // Logged out: Newest / Most liked. Signed in (views come back): Most viewed too.
  const sorts: Array<[IgSort, string]> = [["newest", "Newest"], ...(hasLikes ? [["most-liked", "Most liked"] as [IgSort, string]] : []), ...(hasViews ? [["most-viewed", "Most viewed"] as [IgSort, string]] : [])];
  const current: IgSort = sorts.some(([value]) => value === sort) ? sort : "newest";
  const shown = sortedItems(items, current);
  return (
    <section className="cb-ig-profile" data-testid="ig-profile" aria-label={`@${handle}`}>
      <header className="cb-ig-head">
        <IgImage url={profile?.pic} className="cb-ig-pic" />
        <div className="cb-ig-who">
          <p className="cb-ig-name">{profile?.name || `@${handle}`}</p>
          <p className="cb-ig-sub">
            <span>@{handle}</span>
            {profile && profile.followers !== null && <span>{t("{count} followers", { count: compact(profile.followers) })}</span>}
            {profile && profile.posts !== null && <span>{t("{count} posts", { count: compact(profile.posts) })}</span>}
          </p>
        </div>
        <a className="cb-ig-link" href={profile?.url || profileUrl(handle)} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden />{t("Open on Instagram")}</a>
        {profile && <SaveCreator handle={handle} name={profile.name} />}
      </header>
      {state?.loading && <p className="cb-ig-status" role="status"><Loader2 aria-hidden className="cb-spin" />{t("Opening @{handle}…", { handle })}</p>}
      {state?.error && <p className="cb-ig-error" role="alert" data-testid="ig-error">{t(state.error.message)}</p>}
      {items.length > 0 && (
        <div className="cb-ig-tools">
          <span className="cb-ig-seg" role="group" aria-label={t("Sort")}>
            {sorts.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={current === value} data-testid={`ig-sort-${value}`} onClick={() => useInstagramStore.getState().setSort(value)}>{t(label)}</button>
            ))}
          </span>
          {current !== "newest" && <span className="cb-ig-note">{t("Sorted from the {count} loaded", { count: String(items.length) })}</span>}
          {!hasViews && (
            <button type="button" className="cb-ig-quiet cb-ig-signin" data-testid="ig-sign-in" onClick={() => useInstagramStore.getState().askSignIn(handle)}>{t("Sign in to see views")}</button>
          )}
        </div>
      )}
      {items.length > 0 && (
        <ul className="cb-ig-grid">
          {shown.map((post) => <Tile key={post.code} post={post} handle={handle} ticked={ticked.includes(post.code)} />)}
        </ul>
      )}
      {state?.cursor && (
        <button type="button" className="cb-ig-btn cb-ig-more" data-testid="ig-more" disabled={state.loadingMore} onClick={() => void useInstagramStore.getState().showMore(handle)}>
          {state.loadingMore ? <><Loader2 aria-hidden className="cb-spin" />{t("Loading 12 more…")}</> : t("Show more")}
        </button>
      )}
    </section>
  );
}

function Caption({ text }: { text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > 140 || text.includes("\n");
  return (
    <div className="cb-ig-caption">
      <p data-open={open || !long || undefined}>{text}</p>
      {long && <button type="button" className="cb-ig-quiet" aria-expanded={open} onClick={() => setOpen((on) => !on)}>{open ? t("less") : t("more")}</button>}
    </div>
  );
}

/** "17× their usual likes (their last 12 average 2.4K)", only with 6+ other posts loaded (usual.ts). */
function usualLine(t: ReturnType<typeof useT>, usual: Usual): string {
  const values = { metric: usual.metric === "views" ? t("views") : t("likes"), count: String(usual.count), average: compact(Math.round(usual.average)) };
  if (usual.times >= 1.5) return t("{times}× their usual {metric} (their last {count} average {average})", { ...values, times: String(usual.times >= 10 ? Math.round(usual.times) : Math.round(usual.times * 10) / 10) });
  if (usual.times <= 0.67) return t("{percent}% of their usual {metric} (their last {count} average {average})", { ...values, percent: String(Math.max(1, Math.round(usual.times * 100))) });
  return t("About their usual {metric} (their last {count} average {average})", values);
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

function ReelView({ code }: { code: string }) {
  const t = useT();
  const state = useInstagramStore((s) => s.reels[code]);
  const from = useInstagramStore((s) => (s.view?.kind === "reel" ? s.view.from : undefined));
  const reel = state?.reel;

  // ← and → move between reels, unless the person is typing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      if (event.key === "ArrowLeft") useInstagramStore.getState().step(-1);
      else if (event.key === "ArrowRight") useInstagramStore.getState().step(1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const use = () => {
    useInstagramStore.getState().tick(code, true);
    study([code]);
  };
  const handle = reel?.handle || from || "";
  const posts = useInstagramStore((s) => (handle ? s.profiles[handle]?.items : undefined));
  const usual = reel && posts ? usualComparison(reel, posts) : null;
  return (
    <section className="cb-ig-reel" data-testid="ig-reel" data-code={code} aria-label={t("Reel")}>
      <div className="cb-ig-reelbar">
        <button type="button" className="cb-ig-btn" data-quiet onClick={() => useInstagramStore.getState().back()}><ArrowLeft aria-hidden />{from ? t("Back to @{handle}", { handle: from }) : t("Back")}</button>
        <span className="cb-sp" />
        <button type="button" className="cb-ig-icon" aria-label={t("Previous reel")} title={t("Previous reel")} onClick={() => useInstagramStore.getState().step(-1)}><ChevronLeft aria-hidden /></button>
        <button type="button" className="cb-ig-icon" aria-label={t("Next reel")} title={t("Next reel")} onClick={() => useInstagramStore.getState().step(1)}><ChevronRight aria-hidden /></button>
      </div>
      <div className="cb-ig-player">
        {state?.videoSrc ? (
          <video key={state.videoSrc} src={state.videoSrc} controls playsInline className="cb-ig-video" data-testid="ig-video" />
        ) : (
          <>
            <IgImage url={reel?.thumb} className="cb-ig-video" />
            {state?.loading && <p className="cb-ig-loading" role="status"><Loader2 aria-hidden className="cb-spin" />{t("Downloading the reel to this computer…")}</p>}
          </>
        )}
      </div>
      {state?.error && <p className="cb-ig-error" role="alert" data-testid="ig-error">{t(state.error.message)}</p>}
      {reel && (
        <div className="cb-ig-facts">
          <p className="cb-ig-sub">
            {handle && <span className="cb-ig-name">@{handle}</span>}
            <a className="cb-ig-link" href={reel.url || reelUrl(code)} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden />{t("Open on Instagram")}</a>
          </p>
          <p className="cb-ig-stats">
            {reel.views !== null && <span className="cb-ig-num"><Eye aria-hidden />{t("{count} views", { count: compact(reel.views) })}</span>}
            {reel.likes !== null && <span className="cb-ig-num"><Heart aria-hidden />{t("{count} likes", { count: compact(reel.likes) })}</span>}
            {reel.comments !== null && <span className="cb-ig-num"><MessageCircle aria-hidden />{t("{count} comments", { count: compact(reel.comments) })}</span>}
            {reel.postedAt !== null && <span className="cb-ig-when">{new Date(reel.postedAt * 1000).toLocaleDateString()}</span>}
          </p>
          {usual && <p className="cb-ig-usual" data-testid="ig-usual">{usualLine(t, usual)}</p>}
          <Caption text={reel.caption} />
        </div>
      )}
      <div className="cb-ig-actions">
        <button type="button" className="cb-ig-btn cb-ig-primary" data-testid="ig-use" onClick={use}>{t("Use as inspiration")}</button>
        <button type="button" className="cb-ig-btn" data-testid="ig-pass" onClick={() => useInstagramStore.getState().pass(code)}>{t("Not this one")}</button>
      </div>
    </section>
  );
}

/** "3 picked · Clear · Study 3 reels": stuck to the bottom of the tab, orange only when something is picked. */
function StudyBar({ solid, always }: { solid: boolean; always?: boolean }) {
  const t = useT();
  const ticked = useInstagramStore((s) => s.ticked);
  const progress = useInstagramStore((s) => s.study);
  if (!ticked.length && !progress && !always) return null;
  const picked = ticked.length > 0;
  return (
    <div className="cb-ig-studybar" data-testid="ig-studybar">
      {progress && (progress.active || progress.problems.length > 0) && (
        <div className="cb-ig-progress" data-testid="ig-study-progress" role="status">
          {progress.active && (
            <p><Loader2 aria-hidden className="cb-spin" />{progress.codes.length > 1 ? t("Studying {done} of {total}…", { done: String(Math.min(progress.done + 1, progress.codes.length)), total: String(progress.codes.length) }) : t("Studying…")}{progress.step && <span className="cb-ig-note"> {stepWords(t, progress.step)}</span>}</p>
          )}
          {progress.problems.map((line) => <p key={line} className="cb-ig-error">{t(line)}</p>)}
        </div>
      )}
      <span className="cb-ig-studyrow">
        <span className="cb-ig-picked" data-testid="ig-picked">{picked ? t("{count} picked", { count: String(ticked.length) }) : t("Tick reels to study them")}</span>
        {picked && <button type="button" className="cb-ig-btn" data-quiet onClick={() => useInstagramStore.getState().clearTicks()}>{t("Clear")}</button>}
        <span className="cb-sp" />
        <button type="button" className={solid && picked ? "cb-ig-btn cb-ig-primary" : "cb-ig-btn"} data-testid="ig-study" disabled={!picked || progress?.active} onClick={() => study([...ticked])}>
          {ticked.length === 1 ? t("Study 1 reel") : picked ? t("Study {count} reels", { count: String(ticked.length) }) : t("Study")}
        </button>
      </span>
    </div>
  );
}

function AskDialog() {
  const t = useT();
  const ask = useInstagramStore((s) => s.ask);
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (ask) yes.current?.focus(); }, [ask]);
  if (!ask) return null;
  const answer = (value: boolean) => void useInstagramStore.getState().answer(value);
  const text = ask.kind === "login"
    ? t("Instagram wants you signed in to open this. Use your Instagram login from Chrome?")
    : `${ask.mb ? t("Cobble needs a free tool (yt-dlp, about {mb} MB) to open Instagram links.", { mb: String(ask.mb) }) : t("Cobble needs a free tool (yt-dlp) to open Instagram links.")} ${t("Download it?")}`;
  return (
    <div className="cb-ig-scrim">
      <div className="cb-ig-ask" role="dialog" aria-modal="true" aria-labelledby="cb-ig-ask-q" data-testid="ig-ask" data-kind={ask.kind}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); answer(false); } }}>
        <p id="cb-ig-ask-q">{text}</p>
        {ask.kind === "login" && <p className="cb-ig-note">{t("Cobble reads it for this one request and never keeps it.")}</p>}
        <span className="cb-ig-askrow">
          <button type="button" className="cb-ig-btn" data-testid="ig-ask-no" onClick={() => answer(false)}>{ask.kind === "login" ? t("No thanks") : t("Not now")}</button>
          <button type="button" className="cb-ig-btn" data-solid ref={yes} data-testid="ig-ask-yes" onClick={() => answer(true)}>{ask.kind === "login" ? t("Use my Chrome login") : t("Download")}</button>
        </span>
      </div>
    </div>
  );
}

function ToolLine() {
  const t = useT();
  const [tool, setTool] = useState<IgToolStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    igToolStatus().then((status) => live && setTool(status), () => undefined);
    return () => { live = false; };
  }, []);
  if (!tool?.installed) return null;
  const update = () => {
    setBusy(true);
    igToolInstall(true)
      .then((status) => setTool(status))
      .catch((error: unknown) => useInstagramStore.getState().setNotice(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };
  return (
    <p className="cb-ig-tool" data-testid="ig-tool">
      <span>{tool.version ? t("yt-dlp {version}", { version: tool.version }) : t("yt-dlp")}</span>
      <button type="button" className="cb-ig-btn" data-quiet disabled={busy} onClick={update}>{busy ? <><Loader2 aria-hidden className="cb-spin" />{t("Updating…")}</> : t("Update")}</button>
    </p>
  );
}

/** The fallback that always works, bridge or not: drop a reel's video file in (or pick it) and Cobble studies it. */
function DropFile() {
  const t = useT();
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState("");
  const busy = useInstagramStore((s) => Boolean(s.study?.active));
  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (!file.type.startsWith("video/") && !/\.(mp4|mov|m4v|webm)$/i.test(file.name)) {
      setProblem(t("{name} is not a video.", { name: file.name }));
      return;
    }
    setProblem("");
    window.dispatchEvent(new CustomEvent(IG_FILE_EVENT, { detail: { file } }));
  };
  return (
    <div className="cb-ig-drop" data-over={over || undefined} data-testid="ig-drop"
      onDragOver={(event) => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); take(event.dataTransfer.files); }}>
      <span>{t("Or drop a reel's video file here.")}</span>
      <label className="cb-ig-btn" data-quiet>
        {t("Choose a file")}
        <input type="file" accept="video/*" className="sr-only" data-testid="ig-file" disabled={busy} onChange={(event) => { take(event.target.files); event.target.value = ""; }} />
      </label>
      {problem && <p className="cb-ig-error" role="alert">{problem}</p>}
    </div>
  );
}

/** A dropped video file, for the study pipeline (services/instagram/install.ts listens). */
export const IG_FILE_EVENT = "cobble:ig-study-file";

function Studied() {
  const t = useT();
  const items = useInspirationStore((s) => s.items);
  const studied = items.filter((item) => item.source);
  if (!studied.length) return null;
  return (
    <section className="cb-ig-studied" aria-labelledby="cb-ig-studied-h">
      <h3 id="cb-ig-studied-h">{t("Studied")}</h3>
      <ul>{studied.map((item) => <li key={item.id} data-testid="ig-studied"><StudiedReelCard item={item} /></li>)}</ul>
    </section>
  );
}

/** The Inspiration tab. */
export function InstagramPane() {
  const t = useT();
  // Re-render when the bridge pairs or drops.
  useSyncExternalStore(subscribeBridge, getBridgeSnapshot, getBridgeSnapshot);
  const available = igAvailable();
  const view = useInstagramStore((s) => s.view);
  const notice = useInstagramStore((s) => s.notice);

  if (!available) {
    return (
      <div className="cb-ig" data-testid="ig-pane">
        <div className="cb-ig-nobridge" data-testid="ig-no-bridge">
          <p>{t("Instagram opens through your Cobble bridge. Connect it first")}</p>
          <AgentBridgeChip />
        </div>
        <DropFile />
        <StudyBar solid />
        <Studied />
      </div>
    );
  }
  return (
    <div className="cb-ig" data-testid="ig-pane">
      {view?.kind !== "reel" && <PasteField />}
      {notice && (
        <p className="cb-ig-notice" role="status" data-testid="ig-notice">
          {t(notice)} <button type="button" className="cb-ig-quiet" onClick={() => useInstagramStore.getState().setNotice("")}>{t("Dismiss")}</button>
        </p>
      )}
      {view?.kind === "profile" && <ProfileView handle={view.handle} />}
      {view?.kind === "reel" && <ReelView code={view.code} />}
      {!view && <p className="cb-ig-note cb-ig-empty">{t("A profile shows its newest reels here. A reel link opens the reel.")}</p>}
      <StudyBar solid={view?.kind !== "reel"} always={view?.kind === "profile"} />
      {view?.kind !== "reel" && <DropFile />}
      <Studied />
      <ToolLine />
      <AskDialog />
    </div>
  );
}
