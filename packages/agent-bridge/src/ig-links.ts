/**
 * Instagram links the person pastes (prompt 19): a reel or post, or a profile. Shared by the bridge and the editor,
 * so both read a link the same way. Only links the person gave are ever opened; this file never fetches anything.
 *
 *   https://www.instagram.com/reel/<code>/   /reels/<code>/   /p/<code>/   /tv/<code>/   (also /<user>/reel/<code>/)
 *   https://www.instagram.com/<name>/   instagram.com/<name>   @name   https://instagr.am/p/<code>/
 *   any of them with ?igsh=… ?utm_source=… #… or a trailing slash, http or https, www., m. or no subdomain
 */

export type InstagramLink =
  | { kind: "reel"; code: string; url: string }
  | { kind: "profile"; handle: string; url: string };

/** Paths on instagram.com that are pages of Instagram, not profiles. */
const NOT_PROFILES = new Set([
  "explore", "accounts", "about", "developer", "legal", "direct", "stories", "reels", "reel", "p", "tv", "web", "api",
  "graphql", "challenge", "privacy", "terms", "emails", "session", "login", "signup", "help", "press", "jobs", "blog",
  "static", "download", "nametag", "directory", "topics", "locations", "tags", "your_activity", "ar", "embed",
]);

/** A handle: letters, digits, dots and underscores, at most 30, not starting or ending with a dot. */
const HANDLE = /^(?!\.)[A-Za-z0-9._]{1,30}(?<!\.)$/;
const CODE = /^[A-Za-z0-9_-]{5,60}$/;
const HOSTS = /^(?:www\.|m\.)?(?:instagram\.com|instagr\.am)$/i;

export const reelUrl = (code: string) => `https://www.instagram.com/reel/${code}/`;
export const profileUrl = (handle: string) => `https://www.instagram.com/${handle}/`;

/** One link or handle, or null when it is not an Instagram reel, post or profile. */
export function parseInstagramLink(input: string): InstagramLink | null {
  const text = input.trim().replace(/[),.;:!?'"”’>\]]+$/, "");
  if (!text) return null;
  const at = /^@([A-Za-z0-9._]{1,30})$/.exec(text);
  if (at) return HANDLE.test(at[1]) ? { kind: "profile", handle: at[1].toLowerCase(), url: profileUrl(at[1].toLowerCase()) } : null;
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !HOSTS.test(url.hostname)) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (!parts.length) return null;
  // /reel/<code>, /reels/<code>, /p/<code>, /tv/<code>, and the same after a user name.
  const at2 = parts.findIndex((p) => ["reel", "reels", "p", "tv"].includes(p.toLowerCase()));
  const tabOnly = at2 === 1 && parts.length === 2 && parts[1].toLowerCase() === "reels";
  if (at2 >= 0 && at2 <= 1 && !tabOnly) {
    const code = parts[at2 + 1];
    if (code && CODE.test(code)) return { kind: "reel", code, url: reelUrl(code) };
    return null;
  }
  const name = parts[0];
  if (NOT_PROFILES.has(name.toLowerCase()) || !HANDLE.test(name)) return null;
  // /<name>/, /<name>/reels/, /<name>/tagged/: all the profile.
  if (parts.length > 1 && !["reels", "tagged", "feed", "saved"].includes(parts[1].toLowerCase())) return null;
  const handle = name.toLowerCase();
  return { kind: "profile", handle, url: profileUrl(handle) };
}

/** Every Instagram link in a message, in order, each once. Bare @names count only when the whole message is one. */
export function findInstagramLinks(message: string): InstagramLink[] {
  const out: InstagramLink[] = [];
  const seen = new Set<string>();
  const add = (link: InstagramLink | null) => {
    if (!link) return;
    const key = link.kind === "reel" ? `r:${link.code}` : `u:${link.handle}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(link);
  };
  for (const match of message.matchAll(/(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/[^\s<>"]*/gi)) add(parseInstagramLink(match[0]));
  if (!out.length && /^\s*@[A-Za-z0-9._]{1,30}\s*$/.test(message)) add(parseInstagramLink(message));
  return out;
}
