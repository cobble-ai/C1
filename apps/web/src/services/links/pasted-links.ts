/**
 * Links recognised the moment they are pasted (prompt 20, part 3), in the start box, the chat box and the
 * inspiration board. Instagram profiles and reels or posts get a card; TikTok and YouTube Shorts single links get a
 * reel card that says Cobble can't open them yet; any other link gets no card and is sent as text.
 */
import { findInstagramLinks } from "@openreel/agent-bridge/ig-links";

export type PastedLink =
  | { kind: "ig-profile"; handle: string; url: string }
  | { kind: "ig-reel"; code: string; url: string }
  | { kind: "tiktok"; url: string }
  | { kind: "short"; url: string }
  | { kind: "other"; url: string };

const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"]+|\b(?:www\.|m\.|vm\.|vt\.)?(?:instagram\.com|instagr\.am|tiktok\.com|youtube\.com|youtu\.be)\/[^\s<>"]*/gi;
const TRAILING = /[),.;:!?'"”’>\]]+$/;

/** A TikTok video (tiktok.com/@name/video/<id>, or a vm./vt. short link) or a YouTube Short (youtube.com/shorts/<id>). */
export function otherReelKind(raw: string): "tiktok" | "short" | null {
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  if (host === "tiktok.com" && parts.length >= 3 && parts[0].startsWith("@") && parts[1] === "video" && /^\d{5,}$/.test(parts[2])) return "tiktok";
  if ((host === "vm.tiktok.com" || host === "vt.tiktok.com") && parts.length === 1 && /^[A-Za-z0-9]{5,}$/.test(parts[0])) return "tiktok";
  if (host === "youtube.com" && parts[0] === "shorts" && /^[A-Za-z0-9_-]{6,}$/.test(parts[1] ?? "")) return "short";
  return null;
}

/** Every link in the text, in order, each once, with what it is. */
export function findPastedLinks(text: string): PastedLink[] {
  const out: PastedLink[] = [];
  const seen = new Set<string>();
  const push = (key: string, link: PastedLink) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push(link);
  };
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const raw = match[0].replace(TRAILING, "");
    const [ig] = findInstagramLinks(raw);
    if (ig) {
      if (ig.kind === "profile") push(`u:${ig.handle}`, { kind: "ig-profile", handle: ig.handle, url: ig.url });
      else push(`r:${ig.code}`, { kind: "ig-reel", code: ig.code, url: ig.url });
      continue;
    }
    const other = otherReelKind(raw);
    const url = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
    push(`o:${url}`, { kind: other ?? "other", url });
  }
  return out;
}

/** The links that get a card (everything but "other"). */
export const carded = (links: readonly PastedLink[]) => links.filter((link) => link.kind !== "other");
