import { create } from "zustand";
import { persist } from "zustand/middleware";
import { parseInstagramLink, type InstagramLink } from "@openreel/agent-bridge/ig-links";
import { IgApiError, igDownload, igMore, igProfile, igReel, igToolInstall, igVideo, type IgErrorKind, type IgPost, type IgProfile, type IgReel } from "../services/instagram/ig-api";

/**
 * Instagram in the editor (prompt 19): what's open in the Inspiration tab, the profiles and reels loaded this
 * session, the ticks for "Study 3 reels", and the two questions the bridge may need answered first (sign in with
 * Chrome's Instagram login; download yt-dlp). Only links the person pasted are opened. Nothing here is a cookie.
 */

export type IgView = { kind: "profile"; handle: string } | { kind: "reel"; code: string; from?: string } | null;
export type IgSort = "newest" | "most-liked" | "most-viewed";

export interface IgProblem {
  kind: IgErrorKind;
  message: string;
}

export interface ProfileState {
  profile?: IgProfile;
  items: IgPost[];
  cursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  error?: IgProblem;
  signedIn: boolean;
}

export interface ReelState {
  reel?: IgReel;
  loading: boolean;
  /** An object URL of the downloaded copy, for the player. */
  videoSrc?: string;
  error?: IgProblem;
}

/** A question the person answers in the app before the bridge goes on. */
export type IgAsk = { kind: "login"; label: string; optional?: boolean } | { kind: "tool"; mb: number | null };

export interface StudyProgress {
  codes: string[];
  done: number;
  /** "Downloading", "Listening", "Looking at the picture", "Writing the breakdown". */
  step: string;
  active: boolean;
  problems: string[];
}

/** The profile view's message when a profile can't be opened at all. */
export const PROFILE_BLOCKED = "Instagram didn't let Cobble open this profile. Paste reel links instead.";

interface IgState {
  view: IgView;
  profiles: Record<string, ProfileState>;
  reels: Record<string, ReelState>;
  ticked: string[];
  sort: IgSort;
  ask: IgAsk | null;
  /** The person's own profile handle (Part 5), remembered on this device. */
  myHandle: string;
  /** Codes the person said "Not this one" to, this session. */
  passed: string[];
  study: StudyProgress | null;
  /** A plain line about the last thing that went wrong outside a view (shown as a status). */
  notice: string;

  /** Open a link or @name the person pasted. Returns what it was, or null when it isn't Instagram. */
  openLink: (input: string) => InstagramLink | null;
  loadProfile: (handle: string, options?: { useLogin?: boolean; force?: boolean }) => Promise<void>;
  /** "Sign in to see views": asks the in-app question first, then reloads the profile with the Chrome login. */
  askSignIn: (handle: string) => void;
  showMore: (handle: string) => Promise<void>;
  openReel: (code: string, from?: string, options?: { useLogin?: boolean }) => Promise<void>;
  /** "Not this one": unticks it and opens the next reel. */
  pass: (code: string) => void;
  step: (direction: 1 | -1) => void;
  back: () => void;
  tick: (code: string, on?: boolean) => void;
  clearTicks: () => void;
  setSort: (sort: IgSort) => void;
  setMyHandle: (handle: string) => void;
  answer: (yes: boolean) => Promise<void>;
  setStudy: (study: StudyProgress | null) => void;
  setNotice: (notice: string) => void;
}

const problem = (error: unknown): IgProblem =>
  error instanceof IgApiError ? { kind: error.kind, message: error.message } : { kind: "network", message: error instanceof Error ? error.message : "Something went wrong." };

const SIGNED_IN_NO_VIEWS = "Instagram didn't give Cobble the views with your login, so this shows what's public. Try again later.";

/** How many of a profile's newest reels get their likes read, logged out (one request each). */
export const FILL_LIKES = 12;

/** What to retry once the person answers a question. Not state: a function can't be stored or persisted. */
let pendingRetry: ((answer: { useLogin?: boolean }) => Promise<void>) | null = null;

/** The posts of a profile, sorted. Most viewed falls back to newest when Instagram gave no views. */
export function sortedItems(items: readonly IgPost[], sort: IgSort): IgPost[] {
  const key = sort === "most-viewed" ? "views" : sort === "most-liked" ? "likes" : null;
  if (!key || !items.some((item) => item[key] !== null)) return [...items];
  return [...items].sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1));
}

/** The video posts of the profile a reel was opened from, in grid order, for the arrows. */
function neighbours(state: IgState, from: string | undefined): string[] {
  if (!from) return state.ticked;
  const profile = state.profiles[from];
  if (!profile) return [];
  return sortedItems(profile.items, state.sort).filter((item) => item.kind === "reel" || item.kind === "video").map((item) => item.code);
}

export const useInstagramStore = create<IgState>()(
  persist(
    (set, get) => {
      const needs = (error: unknown, label: string, retry: (answer: { useLogin?: boolean }) => Promise<void>): boolean => {
        if (!(error instanceof IgApiError)) return false;
        if (error.kind === "login_needed") {
          pendingRetry = retry;
          set({ ask: { kind: "login", label } });
          return true;
        }
        if (error.kind === "needs_tool") {
          pendingRetry = retry;
          set({ ask: { kind: "tool", mb: error.mb } });
          return true;
        }
        return false;
      };

      /**
       * Logged out, Instagram's grid has no likes or exact dates; each reel's own page has them. So the newest
       * FILL_LIKES video posts are read one after another (the bridge caches each), for the tiles, Most liked and
       * the usual comparison. It stops at the first refusal, so a rate limit costs one request.
       */
      const fillLikes = async (handle: string): Promise<void> => {
        const wanted = (get().profiles[handle]?.items ?? []).filter((item) => item.likes === null && (item.kind === "reel" || item.kind === "video")).slice(0, FILL_LIKES).map((item) => item.code);
        for (const code of wanted) {
          let reel: Awaited<ReturnType<typeof igReel>>;
          try {
            reel = await igReel(`https://www.instagram.com/reel/${code}/`);
          } catch {
            return;
          }
          set((state) => {
            const current = state.profiles[handle];
            if (!current) return {};
            const items = current.items.map((item) => (item.code === code ? { ...item, likes: reel.likes ?? item.likes, views: reel.views ?? item.views, postedAt: reel.postedAt ?? item.postedAt } : item));
            return { profiles: { ...state.profiles, [handle]: { ...current, items } } };
          });
        }
      };

      return {
        view: null,
        profiles: {},
        reels: {},
        ticked: [],
        sort: "newest",
        ask: null,
        myHandle: "",
        passed: [],
        study: null,
        notice: "",

        openLink: (input) => {
          const link = parseInstagramLink(input);
          if (!link) return null;
          if (link.kind === "profile") {
            set({ view: { kind: "profile", handle: link.handle } });
            void get().loadProfile(link.handle);
          } else {
            void get().openReel(link.code);
          }
          return link;
        },

        loadProfile: async (handle, options = {}) => {
          const current = get().profiles[handle];
          if (current?.profile && !options.force && !options.useLogin) return;
          const empty: ProfileState = { items: [], cursor: null, signedIn: false, loading: false, loadingMore: false };
          set((state) => ({ profiles: { ...state.profiles, [handle]: { ...empty, ...current, loading: true, loadingMore: false, error: undefined } } }));
          try {
            const profile = await igProfile(`@${handle}`, { useLogin: options.useLogin });
            set((state) => ({ profiles: { ...state.profiles, [handle]: { profile, items: profile.items, cursor: profile.cursor, loading: false, loadingMore: false, signedIn: profile.signedIn } } }));
            // Signed in but Instagram gave no views: say so, instead of a grid that looks the same as before.
            if (options.useLogin && !profile.items.some((item) => item.views !== null)) set({ notice: SIGNED_IN_NO_VIEWS });
            void fillLikes(handle);
          } catch (error) {
            // "Sign in to see views" on a profile that's already open: keep what's on screen and say what happened.
            if (options.useLogin && current?.profile) {
              set((state) => ({ profiles: { ...state.profiles, [handle]: { ...current, loading: false, loadingMore: false, error: undefined } }, notice: problem(error).message }));
              return;
            }
            const asked = !options.useLogin && needs(error, `@${handle}`, (answer) => get().loadProfile(handle, { ...answer, force: true }));
            const shown = problem(error);
            const blocked = ["login_needed", "login_unavailable", "tool_out_of_date"].includes(shown.kind) ? { kind: shown.kind, message: PROFILE_BLOCKED } : shown;
            set((state) => ({ profiles: { ...state.profiles, [handle]: { ...empty, ...state.profiles[handle], loading: false, loadingMore: false, error: asked ? undefined : blocked } } }));
          }
        },

        showMore: async (handle) => {
          const current = get().profiles[handle];
          if (!current?.cursor || current.loadingMore) return;
          set((state) => ({ profiles: { ...state.profiles, [handle]: { ...current, loadingMore: true, error: undefined } } }));
          try {
            const more = await igMore(`@${handle}`, current.cursor, { useLogin: current.signedIn });
            set((state) => {
              const now = state.profiles[handle] ?? current;
              const seen = new Set(now.items.map((item) => item.code));
              return { profiles: { ...state.profiles, [handle]: { ...now, items: [...now.items, ...more.items.filter((item) => !seen.has(item.code))], cursor: more.cursor, loadingMore: false } } };
            });
          } catch (error) {
            set((state) => ({ profiles: { ...state.profiles, [handle]: { ...(state.profiles[handle] ?? current), loadingMore: false, error: problem(error) } } }));
          }
        },

        openReel: async (code, from, options = {}) => {
          set({ view: { kind: "reel", code, from } });
          const current = get().reels[code];
          if (current?.reel && current.videoSrc && !options.useLogin) return;
          set((state) => ({ reels: { ...state.reels, [code]: { ...current, loading: true, error: undefined } } }));
          const input = `https://www.instagram.com/reel/${code}/`;
          try {
            const reel = current?.reel && !options.useLogin ? current.reel : await igReel(input, options);
            set((state) => ({ reels: { ...state.reels, [code]: { ...state.reels[code], reel, loading: reel.kind === "reel" || reel.kind === "video" } } }));
            if (reel.kind !== "reel" && reel.kind !== "video") return;
            // The reel view plays the downloaded copy: the video is fetched once, into the bridge's data folder.
            const entry = await igDownload(input, options);
            const file = await igVideo(entry.id);
            const videoSrc = URL.createObjectURL(file);
            set((state) => ({ reels: { ...state.reels, [code]: { ...state.reels[code], reel: { ...entry.reel, ...reel, videoUrl: null }, videoSrc, loading: false } } }));
          } catch (error) {
            const asked = !options.useLogin && needs(error, "this reel", (answer) => get().openReel(code, from, answer));
            set((state) => ({ reels: { ...state.reels, [code]: { ...state.reels[code], loading: false, error: asked ? undefined : problem(error) } } }));
          }
        },

        pass: (code) => {
          set((state) => ({ ticked: state.ticked.filter((c) => c !== code), passed: [...new Set([...state.passed, code])] }));
          get().step(1);
        },

        step: (direction) => {
          const state = get();
          if (state.view?.kind !== "reel") return;
          const list = neighbours(state, state.view.from);
          const at = list.indexOf(state.view.code);
          const next = list[at + direction];
          if (at >= 0 && next) void get().openReel(next, state.view.from);
        },

        back: () => {
          const view = get().view;
          set({ view: view?.kind === "reel" && view.from ? { kind: "profile", handle: view.from } : null });
        },

        tick: (code, on) =>
          set((state) => {
            const has = state.ticked.includes(code);
            const want = on ?? !has;
            if (want === has) return {};
            return { ticked: want ? [...state.ticked, code] : state.ticked.filter((c) => c !== code) };
          }),
        clearTicks: () => set({ ticked: [] }),
        setSort: (sort) => set({ sort }),
        askSignIn: (handle) => {
          pendingRetry = (answer) => get().loadProfile(handle, { ...answer, force: true });
          set({ ask: { kind: "login", label: `@${handle}`, optional: true } });
        },
        setMyHandle: (handle) => set({ myHandle: handle.replace(/^@/, "").trim().toLowerCase().slice(0, 30) }),

        answer: async (yes) => {
          const ask = get().ask;
          const retry = pendingRetry;
          pendingRetry = null;
          set({ ask: null });
          if (!ask || !retry) return;
          if (!yes) {
            // An optional sign-in ("Sign in to see views") leaves what's loaded as it is.
            if (ask.kind === "login" && ask.optional) return;
            if (ask.kind === "login") set({ notice: "Cobble didn't use your login. Paste reel links from public accounts, or drop the video file in." });
            else set({ notice: "Cobble didn't download yt-dlp. Drop the video file in instead." });
            // Show the views their plain "couldn't open" state.
            const view = get().view;
            if (view?.kind === "profile") set((state) => ({ profiles: { ...state.profiles, [view.handle]: { ...state.profiles[view.handle], items: state.profiles[view.handle]?.items ?? [], cursor: null, loading: false, loadingMore: false, signedIn: false, error: { kind: "login_needed", message: PROFILE_BLOCKED } } } }));
            if (view?.kind === "reel") set((state) => ({ reels: { ...state.reels, [view.code]: { ...state.reels[view.code], loading: false, error: { kind: ask.kind === "login" ? "login_needed" : "needs_tool", message: ask.kind === "login" ? "Instagram wants you signed in to open this reel. Drop the video file in instead." : "Drop the video file in instead." } } } }));
            return;
          }
          if (ask.kind === "tool") {
            try {
              await igToolInstall(false);
            } catch (error) {
              set({ notice: problem(error).message });
              return;
            }
            await retry({});
            return;
          }
          await retry({ useLogin: true });
        },

        setStudy: (study) => set({ study }),
        setNotice: (notice) => set({ notice }),
      };
    },
    {
      name: "cobble-instagram",
      version: 1,
      // Only the person's own handle and the sort are kept on this device. Never anything from Instagram's servers.
      partialize: (state) => ({ myHandle: state.myHandle, sort: state.sort }),
    },
  ),
);
