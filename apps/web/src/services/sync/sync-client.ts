import { create } from "zustand";
import { SyncApi, SyncHttpError, SyncOfflineError, syncUrlFromEnv, type Methods, type SyncUser } from "./api";
import { keyOf, markLocalChanges, pendingRecords, remoteWins, shadowOf, type Shadow, type SyncRecord } from "./records";
import { appStores, type SyncedStores } from "./stores";

/**
 * Keeps styles, trial sets and inspiration cards in step with a sync server the person runs. Only exists when
 * VITE_COBBLE_SYNC_URL is set: with no address, nothing here is started and no request is made.
 *
 * One pass: note local changes, pull what changed on the server since the last pass (last write wins), then push
 * what is still pending. A pass runs on start, shortly after a local change, every POLL_MS, on focus and when the
 * network comes back.
 */

export type SyncStatus = "signed-out" | "syncing" | "synced" | "offline";

interface SyncState {
  status: SyncStatus;
  user: SyncUser | null;
  methods: Methods | null;
  /** The last problem, in plain words. */
  problem: string | null;
}

export const useSyncStatus = create<SyncState>(() => ({ status: "signed-out", user: null, methods: null, problem: null }));

interface Saved {
  userId: string | null;
  cursor: number;
  shadow: Shadow;
}

export const SAVED_KEY = "cobble-sync";
const POLL_MS = 30_000;
const DEBOUNCE_MS = 800;

export interface ClientOptions {
  stores?: SyncedStores;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  now?: () => number;
  pollMs?: number;
  debounceMs?: number;
}

export class SyncClient {
  private saved: Saved;
  private readonly stores: SyncedStores;
  private readonly storage: ClientOptions["storage"];
  private readonly now: () => number;
  private running: Promise<void> | null = null;
  private again = false;
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private stops: Array<() => void> = [];

  constructor(readonly api: SyncApi, private readonly options: ClientOptions = {}) {
    this.stores = options.stores ?? appStores;
    this.storage = options.storage === undefined ? safeStorage() : options.storage;
    this.now = options.now ?? Date.now;
    this.saved = this.load();
  }

  private load(): Saved {
    try {
      const raw = this.storage?.getItem(SAVED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Saved;
        if (parsed && typeof parsed.cursor === "number" && parsed.shadow) return parsed;
      }
    } catch {
      // A broken save starts over: everything is pulled and compared again.
    }
    return { userId: null, cursor: 0, shadow: {} };
  }

  private save() {
    try {
      this.storage?.setItem(SAVED_KEY, JSON.stringify(this.saved));
    } catch {
      // Storage full or blocked: sync still works for this session.
    }
  }

  private set(patch: Partial<SyncState>) {
    useSyncStatus.setState(patch);
  }

  /** Read which sign-in methods are on and who is signed in, then sync. Listens for changes from then on. */
  async start(): Promise<void> {
    if (!this.stops.length) {
      this.stops.push(this.stores.subscribe(() => {
        this.note();
        this.soon();
      }));
      if (typeof window !== "undefined") {
        const wake = () => void this.syncNow();
        window.addEventListener("online", wake);
        window.addEventListener("focus", wake);
        this.stops.push(() => {
          window.removeEventListener("online", wake);
          window.removeEventListener("focus", wake);
        });
      }
      const poll = setInterval(() => void this.syncNow(), this.options.pollMs ?? POLL_MS);
      this.stops.push(() => clearInterval(poll));
    }
    await this.refresh();
  }

  stop() {
    this.stops.splice(0).forEach((stop) => stop());
    if (this.debounce) clearTimeout(this.debounce);
    this.timers.splice(0).forEach(clearTimeout);
  }

  async refresh(): Promise<void> {
    try {
      const [methods, user] = await Promise.all([this.api.methods(), this.api.me()]);
      this.set({ methods, user, problem: null });
      if (!user) {
        this.set({ status: "signed-out" });
        return;
      }
      if (this.saved.userId !== user.id) {
        // Another account on this device: compare everything afresh, so local items go to this account too.
        this.saved = { userId: user.id, cursor: 0, shadow: {} };
        this.save();
      }
      await this.syncNow();
    } catch (error) {
      this.fail(error);
    }
  }

  /** Stamp local changes now, as they happen, so a change made first is not taken for a later one. */
  private note() {
    if (!useSyncStatus.getState().user) return;
    const next = markLocalChanges(this.stores.read(), this.saved.shadow, this.now());
    if (next === this.saved.shadow) return;
    this.saved.shadow = next;
    this.save();
  }

  private soon() {
    if (!useSyncStatus.getState().user) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.syncNow(), this.options.debounceMs ?? DEBOUNCE_MS);
  }

  /** One pass. If a pass is running, one more runs after it. */
  syncNow(): Promise<void> {
    if (!useSyncStatus.getState().user) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.pass();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async pass() {
    this.set({ status: "syncing" });
    try {
      this.note();

      // Pull.
      for (let page = 0; page < 50; page += 1) {
        const { records, cursor, more } = await this.api.pull(this.saved.cursor);
        this.takeRemote(records);
        this.saved.cursor = cursor;
        this.save();
        if (!more) break;
      }

      // Push, a batch at a time.
      const pending = pendingRecords(this.saved.shadow);
      for (let at = 0; at < pending.length; at += 100) {
        const batch = pending.slice(at, at + 100);
        const { results } = await this.api.push(batch);
        const stale: SyncRecord[] = [];
        results.forEach((result, i) => {
          const sent = batch[i];
          const key = keyOf(sent.kind, sent.id);
          const entry = this.saved.shadow[key];
          if (result.status === "applied") {
            // Only settle it if it was not changed again while the push was out.
            if (entry && entry.updatedAt === sent.updatedAt) this.saved.shadow[key] = { json: entry.json, updatedAt: entry.updatedAt };
          } else if (result.status === "stale") {
            stale.push(result.record);
          } else if (entry && entry.updatedAt === sent.updatedAt) {
            this.saved.shadow[key] = { json: entry.json, updatedAt: entry.updatedAt, refused: result.error };
          }
        });
        this.takeRemote(stale, true);
        this.save();
      }
      const refused = Object.values(this.saved.shadow).find((entry) => entry.refused);
      this.set({ status: "synced", problem: refused?.refused ?? null });
    } catch (error) {
      this.fail(error);
    }
  }

  /** Apply records from the server that win over what this device has. */
  private takeRemote(records: SyncRecord[], force = false) {
    const changes: Array<{ kind: SyncRecord["kind"]; id: string; data: Record<string, unknown> | null }> = [];
    for (const record of records) {
      const key = keyOf(record.kind, record.id);
      if (!force && !remoteWins(record, this.saved.shadow[key])) continue;
      this.saved.shadow[key] = shadowOf(record);
      changes.push({ kind: record.kind, id: record.id, data: record.deleted ? null : record.data });
    }
    // The shadow is set first, so the store change this causes is not taken for a local edit.
    if (changes.length) this.stores.apply(changes);
  }

  private fail(error: unknown) {
    if (error instanceof SyncHttpError && error.status === 401) {
      this.set({ status: "signed-out", user: null, problem: null });
    } else if (error instanceof SyncOfflineError) {
      this.set({ status: "offline", problem: error.message });
    } else {
      this.set({ status: "offline", problem: error instanceof Error ? error.message : String(error) });
    }
  }

  // ---- Account actions, for the menu.

  async sendCode(email: string) {
    await this.api.sendCode(email);
  }

  async signInWithCode(email: string, code: string) {
    await this.api.signInWithCode(email, code);
    await this.refresh();
  }

  /** Leaves the page for Google or GitHub; the server sends the browser back here. */
  async signInWith(provider: "google" | "github") {
    const back = typeof window !== "undefined" ? window.location.href : "";
    const url = await this.api.social(provider, back);
    if (typeof window !== "undefined") window.location.assign(url);
  }

  async signOut() {
    await this.api.signOut();
    this.saved = { userId: null, cursor: 0, shadow: {} };
    this.save();
    this.set({ status: "signed-out", user: null, problem: null });
  }

  async exportData(): Promise<Blob> {
    const data = await this.api.exportData();
    return new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  }

  /** Removes the account and everything on the server. What is on this device stays. */
  async deleteAccount() {
    await this.api.deleteAccount();
    this.saved = { userId: null, cursor: 0, shadow: {} };
    this.save();
    this.set({ status: "signed-out", user: null, problem: null });
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

let shared: SyncClient | null | undefined;

/** The one client for this page, or null when no sync server is set. Started on first use. */
export function syncClient(): SyncClient | null {
  if (shared !== undefined) return shared;
  const url = syncUrlFromEnv();
  shared = url ? new SyncClient(new SyncApi(url)) : null;
  if (shared) {
    void shared.start();
    if (import.meta.env.VITE_OPENREEL_E2E === "1") (window as unknown as { __cobbleSync?: SyncClient }).__cobbleSync = shared;
  }
  return shared;
}
