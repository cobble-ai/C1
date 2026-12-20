/**
 * Your Instagram, in Your style (prompt 19, part 5): the person's own profile link, remembered on this device. Cobble
 * loads their newest 24 posts (12, then 12 more), shows the top 3 reels by views with "Study these", and their own
 * studied reels then show on format cards as "like your reel (your best: 40K views)" instead of "your usual".
 */
import { useState } from "react";
import { parseInstagramLink } from "@openreel/agent-bridge/ig-links";
import { useT } from "@openreel/i18n/react";
import { useInstagramStore, type ProfileState } from "../../../stores/instagram-store";
import { compact, igAvailable, type IgPost } from "../../../services/instagram/ig-api";

/** Their top 3 reels by views, or null when Instagram gave no views (signed out). */
export function topReels(items: readonly IgPost[], count = 3): IgPost[] | null {
  const reels = items.filter((item) => item.kind === "reel" || item.kind === "video");
  if (!reels.some((item) => item.views !== null)) return null;
  return [...reels].sort((a, b) => (b.views ?? -1) - (a.views ?? -1)).slice(0, count);
}

/** Loads the newest 24: the first 12, then "Show more" once. */
export async function loadMine(handle: string): Promise<void> {
  const store = useInstagramStore.getState();
  await store.loadProfile(handle, { force: true });
  if (useInstagramStore.getState().profiles[handle]?.cursor) await useInstagramStore.getState().showMore(handle);
}

export function YourInstagram() {
  const t = useT();
  const myHandle = useInstagramStore((s) => s.myHandle);
  const mine: ProfileState | undefined = useInstagramStore((s) => (s.myHandle ? s.profiles[s.myHandle] : undefined));
  const [input, setInput] = useState(myHandle ? `@${myHandle}` : "");
  const [error, setError] = useState("");
  const save = () => {
    const link = parseInstagramLink(input);
    if (!link || link.kind !== "profile") return setError(t("Paste your profile link, like instagram.com/yourname."));
    setError("");
    useInstagramStore.getState().setMyHandle(link.handle);
    if (igAvailable()) void loadMine(link.handle);
  };
  const top = mine ? topReels(mine.items) : null;
  const reels = mine?.items.filter((item) => item.kind === "reel" || item.kind === "video") ?? [];
  const study = (codes: string[]) => window.dispatchEvent(new CustomEvent("cobble:ig-study", { detail: { codes } }));
  return (
    <section data-testid="your-instagram">
      <h3>{t("Your Instagram")}</h3>
      <div className="cb-s2-row">
        <input className="cb-input" value={input} placeholder={t("instagram.com/yourname")} aria-label={t("Your Instagram profile")} data-testid="your-instagram-input"
          onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Enter") save(); }} />
        <button type="button" className="cb-btn" data-testid="your-instagram-save" onClick={save}>{myHandle ? t("Load my reels") : t("Save")}</button>
      </div>
      {error && <p role="alert" className="cb-s2-muted">{error}</p>}
      {!igAvailable() && myHandle && <p className="cb-s2-muted">{t("Instagram opens through your Cobble bridge. Connect it first")}</p>}
      {mine?.loading || mine?.loadingMore ? <p role="status" className="cb-s2-muted">{t("Loading your reels…")}</p> : null}
      {mine?.error && <p role="alert" className="cb-s2-muted">{mine.error.message}</p>}
      {mine?.profile && !mine.loading && (
        top ? (
          <>
            <p className="cb-s2-muted">{t("Your top 3 of your newest {count} posts, by views:", { count: String(mine.items.length) })}</p>
            <ol data-testid="your-instagram-top">
              {top.map((item) => <li key={item.code}>{item.caption || item.code} · {t("{count} views", { count: compact(item.views) })}</li>)}
            </ol>
            <button type="button" className="cb-btn" data-testid="your-instagram-study" onClick={() => study(top.map((item) => item.code))}>{t("Study these")}</button>
          </>
        ) : (
          <>
            <p className="cb-s2-muted" data-testid="your-instagram-noviews">{t("Loaded your newest {count} posts. Views show when you're signed in, so Cobble can't pick your best ones yet.", { count: String(mine.items.length) })}</p>
            {reels.length > 0 && <button type="button" className="cb-btn" data-testid="your-instagram-study" onClick={() => study(reels.slice(0, 3).map((item) => item.code))}>{t("Study my 3 newest reels")}</button>}
          </>
        )
      )}
    </section>
  );
}
