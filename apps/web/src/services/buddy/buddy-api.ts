/**
 * The editor's side of the buddy in the bridge (prompt 26): the saved creators, what its checks found, and "Check now".
 * The bridge keeps the truth and the schedule; this keeps a copy so Home has something to show before it pairs, and
 * holds what the person changed while it was away until it is back. Nothing here talks to Instagram.
 */
import { create } from "zustand";
import type { BuddyReel, BuddyRun, BuddyStatus, SavedCreator } from "@openreel/agent-bridge/buddy-types";
import { parseInstagramLink } from "@openreel/agent-bridge/ig-links";
import { companionBase, getBridgeSnapshot } from "../../agent-bridge/client";
import { dropIdeasOfCreator } from "./ideas";

const KEY = "cobble-buddy";

interface Kept {
  creators: SavedCreator[];
  reels: BuddyReel[];
  /** Changed while the bridge was away. */
  pending: Array<{ add: string; name?: string } | { remove: string } | { own: string; yes: boolean } | { forget: true }>;
}

interface BuddyState extends Kept {
  status: BuddyStatus | null;
  /** What the buddy is doing in the editor now. */
  doing: "" | "checking" | "reading" | "thinking";
  /** The reel being read, or why the last step did not work, in plain words. */
  note: string;
  /** The bridge is from before prompt 26. */
  old: boolean;
}

function kept(): Kept {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
    return { creators: value?.creators ?? [], reels: value?.reels ?? [], pending: value?.pending ?? [] };
  } catch { return { creators: [], reels: [], pending: [] }; }
}

export const useBuddy = create<BuddyState>()(() => ({ ...kept(), status: null, doing: "", note: "", old: false }));
useBuddy.subscribe((state, before) => {
  if (state.creators === before.creators && state.reels === before.reels && state.pending === before.pending) return;
  try { localStorage.setItem(KEY, JSON.stringify({ creators: state.creators, reels: state.reels, pending: state.pending })); } catch { /* read again from the bridge */ }
});

export const creatorsNow = (): SavedCreator[] => useBuddy.getState().creators;
export const reelsNow = (): BuddyReel[] => useBuddy.getState().reels;
/** The creators to learn from, without their own account. */
export const othersNow = (creators = creatorsNow()): SavedCreator[] => creators.filter((creator) => !creator.own);
/** Reels from the creators they saved. Their own are their own videos (knows.ts), never something to borrow from. */
export function creatorReels(state: Pick<BuddyState, "creators" | "reels"> = useBuddy.getState()): BuddyReel[] {
  const own = new Set(state.creators.filter((creator) => creator.own).map((creator) => creator.handle));
  return own.size ? state.reels.filter((reel) => !own.has(reel.handle)) : state.reels;
}
export const isSaved = (handle: string, creators = creatorsNow()): boolean => creators.some((creator) => creator.handle === handle.toLowerCase());

export const buddyPaired = (): boolean => getBridgeSnapshot().status === "paired";

async function call<T>(path: string, body?: object): Promise<T> {
  if (!buddyPaired()) throw new Error("Cobble's bridge isn't running. Start it, then try again.");
  const { token } = getBridgeSnapshot();
  let response: Response;
  try {
    response = await fetch(`${await companionBase()}${path}`, {
      method: body ? "POST" : "GET", cache: "no-store",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error("Cobble's bridge isn't answering. Start it again, then try again.");
  }
  const value = (await response.json().catch(() => ({}))) as T & { error?: unknown };
  if (response.ok) return value;
  // An older bridge has no such call.
  if (response.status === 404 && path.startsWith("/buddy/status")) useBuddy.setState({ old: true });
  throw new Error(typeof value.error === "string" ? value.error : "Cobble's bridge could not do that. Try again.");
}

const take = (status: BuddyStatus): BuddyStatus => {
  useBuddy.setState({ status, creators: status.creators, reels: status.reels, old: false });
  return status;
};

let flushing: Promise<void> | null = null;
/** Tell the bridge what changed while it was away, in order. */
function flush(): Promise<void> {
  flushing ??= (async () => {
    try {
      while (useBuddy.getState().pending.length) {
        const [next] = useBuddy.getState().pending;
        try {
          if ("forget" in next) await call("/buddy/forget", {});
          else await call("/buddy/creators", next);
        } catch (error) {
          if (!buddyPaired() || useBuddy.getState().old) throw error;
          // Refused (already removed, say): nothing to try again.
        }
        useBuddy.setState((state) => ({ pending: state.pending.slice(1) }));
      }
    } finally { flushing = null; }
  })();
  return flushing;
}

export async function refreshBuddy(): Promise<BuddyStatus | null> {
  if (!buddyPaired()) return null;
  try {
    if (useBuddy.getState().pending.length) await flush();
    return take(await call<BuddyStatus>("/buddy/status"));
  } catch { return null; }
}

/** Save a creator by link or @handle. The answer is why not, in plain words, or null. */
export async function saveCreator(input: string, name = ""): Promise<string | null> {
  const link = parseInstagramLink(input.trim().startsWith("http") || input.includes("instagram.com") ? input.trim() : `@${input.trim().replace(/^@/, "")}`);
  if (!link || link.kind !== "profile") return "That isn't an Instagram profile. Paste its link, or type @ and the name.";
  const handle = link.handle.toLowerCase();
  if (isSaved(handle)) return null;
  if (buddyPaired()) {
    try {
      take(await call<BuddyStatus>("/buddy/creators", { add: `@${handle}`, name }));
      return null;
    } catch (error) { return error instanceof Error ? error.message : "That did not work. Try again."; }
  }
  useBuddy.setState((state) => ({ creators: [...state.creators, { handle, name: name || handle, savedAt: Date.now() }], pending: [...state.pending, { add: `@${handle}`, name }] }));
  return null;
}

/** Remove a creator and everything found about them; their ideas go too. */
export async function removeCreator(input: string): Promise<boolean> {
  const handle = input.trim().replace(/^@/, "").toLowerCase();
  if (!isSaved(handle)) return false;
  dropIdeasOfCreator(handle);
  useBuddy.setState((state) => ({ creators: state.creators.filter((creator) => creator.handle !== handle), reels: state.reels.filter((reel) => reel.handle !== handle), pending: [...state.pending, { remove: handle }] }));
  await refreshBuddy();
  return true;
}

/** "Is this you?", answered: kept here at once, and in the bridge. */
export async function markOwn(handle: string, yes: boolean): Promise<void> {
  if (yes) dropIdeasOfCreator(handle);
  useBuddy.setState((state) => ({
    creators: state.creators.map((creator) => (creator.handle === handle ? { ...creator, own: yes } : yes && creator.own ? { ...creator, own: false } : creator)),
    pending: [...state.pending, { own: handle, yes }],
  }));
  await refreshBuddy();
}

export async function forgetBuddy(): Promise<void> {
  useBuddy.setState({ creators: [], reels: [], status: null, note: "", pending: [{ forget: true }] });
  await refreshBuddy();
}

/** One check now, within the day's limits. Throws in plain words. */
export async function checkNow(): Promise<{ run: BuddyRun; status: BuddyStatus }> {
  if (useBuddy.getState().pending.length) await flush();
  useBuddy.setState({ doing: "checking", note: "" });
  try {
    const answer = await call<{ run: BuddyRun; status: BuddyStatus }>("/buddy/check", {});
    take(answer.status);
    return answer;
  } finally {
    if (useBuddy.getState().doing === "checking") useBuddy.setState({ doing: "" });
  }
}

export async function markUsed(codes: readonly string[]): Promise<void> {
  if (codes.length) take(await call<BuddyStatus>("/buddy/used", { codes }));
}
