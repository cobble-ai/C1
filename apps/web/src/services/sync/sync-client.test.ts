import { afterEach, describe, expect, it, vi } from "vitest";
import { SyncApi, SyncOfflineError, type PushResult } from "./api";
import { keyOf, type LocalItems, type SyncKind, type SyncRecord } from "./records";
import { SyncClient, useSyncStatus } from "./sync-client";
import type { SyncedStores } from "./stores";

/** A server with the same rules as packages/sync-server: per user, last write wins, the loser is kept. */
class FakeServer {
  records = new Map<string, SyncRecord & { rev: number }>();
  history: SyncRecord[] = [];
  rev = 0;
  online = true;
  signedIn = true;
  calls: string[] = [];

  api(): SyncApi {
    const api = new SyncApi("http://sync.test", (() => Promise.reject(new Error("no network in unit tests"))) as typeof fetch);
    const guard = () => {
      if (!this.online) throw new SyncOfflineError("down");
    };
    api.methods = async () => (guard(), { emailCode: true, google: false, github: true });
    api.me = async () => (guard(), this.signedIn ? { id: "u1", email: "a@x.test", name: "" } : null);
    api.pull = async (since) => {
      guard();
      this.calls.push(`pull ${since}`);
      const records = [...this.records.values()].filter((r) => r.rev > since).sort((a, b) => a.rev - b.rev);
      return { records, cursor: records.length ? records[records.length - 1].rev : since, more: false };
    };
    api.push = async (records) => {
      guard();
      this.calls.push(`push ${records.length}`);
      const results: PushResult[] = records.map((record) => {
        const key = keyOf(record.kind, record.id);
        const existing = this.records.get(key);
        if (existing && record.updatedAt <= existing.updatedAt) return { status: "stale", record: existing };
        if (record.kind === ("project" as SyncKind)) return { status: "refused", error: "no" };
        if (existing) this.history.push(existing);
        const stored = { ...record, rev: ++this.rev };
        this.records.set(key, stored);
        return { status: "applied", record: stored };
      });
      return { results };
    };
    return api;
  }
}

/** Three plain lists standing in for the zustand stores. */
function fakeStores() {
  const items: LocalItems = { style: [], trial: [], inspiration: [] };
  const listeners = new Set<() => void>();
  const stores: SyncedStores = {
    read: () => ({ style: [...items.style], trial: [...items.trial], inspiration: [...items.inspiration] }),
    apply: (changes) => {
      for (const { kind, id, data } of changes) {
        const list = items[kind].filter((item) => item.id !== id);
        if (data) list.push(data as { id: string });
        items[kind] = list;
      }
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { items, stores, edit: () => listeners.forEach((listener) => listener()) };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

const clients: SyncClient[] = [];
function device(server: FakeServer, clock: { t: number }) {
  const local = fakeStores();
  const client = new SyncClient(server.api(), { stores: local.stores, storage: memoryStorage(), now: () => clock.t, pollMs: 1e9, debounceMs: 1e9 });
  clients.push(client);
  return { ...local, client };
}

afterEach(() => {
  clients.splice(0).forEach((client) => client.stop());
  useSyncStatus.setState({ status: "signed-out", user: null, methods: null, problem: null });
});

describe("sync client", () => {
  it("is signed out when the server has no session, and makes no record calls", async () => {
    const server = new FakeServer();
    server.signedIn = false;
    const { client } = device(server, { t: 1000 });
    await client.start();
    expect(useSyncStatus.getState()).toMatchObject({ status: "signed-out", methods: { emailCode: true, google: false, github: true } });
    expect(server.calls).toEqual([]);
  });

  it("pushes local items and pulls them on a second device", async () => {
    const server = new FakeServer();
    const clock = { t: 1000 };
    const laptop = device(server, clock);
    laptop.items.style.push({ id: "s1", name: "Punchy", updatedAt: 900 });
    laptop.items.inspiration.push({ id: "i1", kind: "link", name: "A reel", url: "https://example.com" });
    await laptop.client.start();
    expect(useSyncStatus.getState().status).toBe("synced");
    expect(server.records.size).toBe(2);

    const phone = device(server, clock);
    await phone.client.start();
    expect(phone.items.style).toEqual([{ id: "s1", name: "Punchy", updatedAt: 900 }]);
    expect(phone.items.inspiration[0].url).toBe("https://example.com");
    // Taking the server's items is not a local change: nothing is sent back.
    const pushes = server.calls.filter((c) => c.startsWith("push")).length;
    await phone.client.syncNow();
    expect(server.calls.filter((c) => c.startsWith("push")).length).toBe(pushes);
  });

  it("last write wins between two devices, and the older version is kept on the server", async () => {
    const server = new FakeServer();
    const clock = { t: 1000 };
    const a = device(server, clock);
    const b = device(server, clock);
    a.items.style.push({ id: "s1", name: "Original" });
    await a.client.start();
    await b.client.start();

    // Both edit while apart; B edits later.
    clock.t = 2000;
    a.items.style[0] = { id: "s1", name: "From A" };
    clock.t = 3000;
    b.items.style[0] = { id: "s1", name: "From B" };
    await b.client.syncNow();
    clock.t = 2500; // A's clock is behind
    await a.client.syncNow();

    expect(server.records.get("style:s1")!.data).toEqual({ id: "s1", name: "From B" });
    expect(a.items.style[0].name).toBe("From B");
    expect(server.history.map((r) => r.data?.name)).toContain("Original");
  });

  it("a change is stamped when it is made, not when it is sent", async () => {
    const server = new FakeServer();
    const clock = { t: 1000 };
    const a = device(server, clock);
    const b = device(server, clock);
    a.items.trial.push({ id: "t1", name: "Original" });
    await a.client.start();
    await b.client.start();

    clock.t = 2000;
    a.items.trial[0] = { id: "t1", name: "Made first" };
    a.edit();
    clock.t = 3000;
    b.items.trial[0] = { id: "t1", name: "Made second" };
    b.edit();
    await b.client.syncNow();
    clock.t = 9000; // A only gets to send much later
    await a.client.syncNow();
    expect(server.records.get("trial:t1")!.data!.name).toBe("Made second");
    expect(a.items.trial[0].name).toBe("Made second");
  });

  it("a newer local edit is pushed even after the server sent the older one", async () => {
    const server = new FakeServer();
    const clock = { t: 1000 };
    const a = device(server, clock);
    a.items.style.push({ id: "s1", name: "v1" });
    await a.client.start();
    clock.t = 5000;
    a.items.style[0] = { id: "s1", name: "v2" };
    await a.client.syncNow();
    expect(server.records.get("style:s1")!.data!.name).toBe("v2");
    expect(server.history.map((r) => r.data!.name)).toEqual(["v1"]);
  });

  it("deletes travel as deletes", async () => {
    const server = new FakeServer();
    const clock = { t: 1000 };
    const a = device(server, clock);
    const b = device(server, clock);
    a.items.trial.push({ id: "t1", name: "Hooks" });
    await a.client.start();
    await b.client.start();
    expect(b.items.trial).toHaveLength(1);
    clock.t = 2000;
    a.items.trial = [];
    await a.client.syncNow();
    await b.client.syncNow();
    expect(b.items.trial).toEqual([]);
    expect(server.records.get("trial:t1")!.deleted).toBe(true);
  });

  it("goes offline without losing a change, and sends it when back", async () => {
    const server = new FakeServer();
    const clock = { t: 1000 };
    const a = device(server, clock);
    await a.client.start();
    server.online = false;
    a.items.style.push({ id: "s9", name: "Made offline" });
    await a.client.syncNow();
    expect(useSyncStatus.getState().status).toBe("offline");
    server.online = true;
    await a.client.syncNow();
    expect(useSyncStatus.getState().status).toBe("synced");
    expect(server.records.get("style:s9")!.data!.name).toBe("Made offline");
  });

  it("sign out forgets what was agreed, so the next account compares afresh", async () => {
    const server = new FakeServer();
    const a = device(server, { t: 1000 });
    a.items.style.push({ id: "s1", name: "x" });
    await a.client.start();
    a.client.api.signOut = vi.fn(async () => undefined);
    await a.client.signOut();
    expect(useSyncStatus.getState()).toMatchObject({ status: "signed-out", user: null });
    // Local items stay on the device.
    expect(a.items.style).toHaveLength(1);
  });
});
