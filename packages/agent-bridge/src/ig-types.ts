/** What the bridge's Instagram calls answer (prompt 19). Pure types and words, shared by the bridge and the editor. */

export type IgErrorKind =
  | "needs_tool"
  | "no_bridge"
  | "not_instagram"
  | "private"
  | "not_found"
  | "rate_limited"
  | "login_needed"
  | "tool_out_of_date"
  | "login_unavailable"
  | "signed_in_refused"
  | "network";

export const IG_MESSAGES: Record<IgErrorKind, string> = {
  needs_tool: "Cobble needs a free tool (yt-dlp, about 35 MB) to open Instagram links. Download it?",
  no_bridge: "Instagram opens through your Cobble bridge. Connect it first.",
  not_instagram: "That isn't an Instagram reel, post or profile link.",
  private: "This account is private, so Cobble can't open it. Paste reel links from a public account instead.",
  not_found: "Instagram says this page doesn't exist. Check the link.",
  rate_limited: "Instagram asked Cobble to slow down. Try again in a few minutes.",
  login_needed: "Instagram wants you signed in to open this.",
  tool_out_of_date: "Instagram changed its page and Cobble can't read it any more. Update Cobble's bridge, or drop the video file in instead.",
  login_unavailable: "Cobble couldn't use your Instagram login from Chrome. Paste reel links instead, or drop the video file in.",
  signed_in_refused: "Instagram didn't give Cobble the views with your login, so this shows what's public. Try again later.",
  network: "Cobble couldn't reach Instagram. Check your internet connection and try again.",
};

export type IgPostKind = "reel" | "video" | "photo" | "carousel";

/** One tile of a profile grid. Views and likes are null when Instagram didn't give them (always, logged out). */
export interface IgPost {
  code: string;
  url: string;
  kind: IgPostKind;
  thumb: string;
  /** The first line of the caption. */
  caption: string;
  /** Seconds since 1970. Logged out, worked out from the post's id (within a day). */
  postedAt: number | null;
  views: number | null;
  likes: number | null;
}

export interface IgProfile {
  handle: string;
  name: string;
  pic: string;
  url: string;
  followers: number | null;
  posts: number | null;
  verified: boolean;
  items: IgPost[];
  /** Pass back for "Show more". Null when there are no more. */
  cursor: string | null;
  signedIn: boolean;
}

export interface IgReel {
  code: string;
  url: string;
  handle: string;
  name: string;
  caption: string;
  kind: IgPostKind;
  likes: number | null;
  comments: number | null;
  views: number | null;
  postedAt: number | null;
  thumb: string;
  /** Instagram's own link to the video file. Null for a photo. Short-lived, so download soon. */
  videoUrl: string | null;
  width: number | null;
  height: number | null;
  signedIn: boolean;
  /** Questions among the comments the page itself carries (12 at most, logged out). No names, never the creator's own. */
  questions?: IgQuestion[];
  /** How many comments the page carried, so "3 of the 12 Cobble could read" is a real count. */
  commentsRead?: number;
}

export interface IgQuestion {
  id: string;
  text: string;
}

export interface IgCacheEntry {
  id: string;
  reel: IgReel;
  hasVideo: boolean;
  bytes: number;
  savedAt: number;
}

