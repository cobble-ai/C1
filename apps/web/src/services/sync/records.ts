/**
 * The pure half of sync: turn the three synced stores into records, find what changed since the last sync, and
 * decide what a pulled record does. Last write wins by updatedAt, on the server and here.
 *
 * The "shadow" is what this device last agreed with the server, per record: the JSON and its time. A local change
 * is any item whose JSON differs from its shadow; a local delete is a shadow with no item. `pending` marks a change
 * not yet confirmed by the server, so it is sent again after a failed push and is not overwritten by an older pull.
 */

export type SyncKind = "style" | "trial" | "inspiration";
export const SYNC_KINDS: readonly SyncKind[] = ["style", "trial", "inspiration"];

export interface SyncRecord {
  kind: SyncKind;
  id: string;
  data: Record<string, unknown> | null;
  updatedAt: number;
  deleted?: boolean;
}

export interface ShadowEntry {
  /** JSON of the data, or null for a delete. */
  json: string | null;
  updatedAt: number;
  pending?: boolean;
  /** The server refused this version; it is not sent again until it changes. */
  refused?: string;
}

export type Shadow = Record<string, ShadowEntry>;
export type LocalItems = Record<SyncKind, Array<{ id: string } & Record<string, unknown>>>;

export const keyOf = (kind: SyncKind, id: string) => `${kind}:${id}`;
export const splitKey = (key: string): [SyncKind, string] => {
  const at = key.indexOf(":");
  return [key.slice(0, at) as SyncKind, key.slice(at + 1)];
};

/** Stable JSON: keys sorted, so the same item always gives the same text. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return item;
  });
}

/**
 * Mark what changed locally since the shadow, with a time later than anything seen for that record. Returns the
 * next shadow (changes marked pending), or the same object when nothing changed. Unchanged pending entries stay pending.
 */
export function markLocalChanges(items: LocalItems, shadow: Shadow, now: number): Shadow {
  const next: Shadow = { ...shadow };
  let changed = false;
  const present = new Set<string>();
  for (const kind of SYNC_KINDS) {
    for (const item of items[kind]) {
      const key = keyOf(kind, item.id);
      present.add(key);
      const json = stableJson(item);
      const known = shadow[key];
      if (known && known.json === json) continue;
      // A style carries the time it was edited; the others are stamped when the change is noticed, which the client
      // does as each change happens.
      const own = kind === "style" && typeof item.updatedAt === "number" && item.updatedAt > 0 ? item.updatedAt : now;
      next[key] = { json, updatedAt: Math.max(own, (known?.updatedAt ?? 0) + 1), pending: true };
      changed = true;
    }
  }
  for (const [key, known] of Object.entries(shadow)) {
    if (present.has(key) || known.json === null) continue;
    next[key] = { json: null, updatedAt: Math.max(now, known.updatedAt + 1), pending: true };
    changed = true;
  }
  return changed ? next : shadow;
}

/** The records to send: every pending entry. */
export function pendingRecords(shadow: Shadow): SyncRecord[] {
  const out: SyncRecord[] = [];
  for (const [key, entry] of Object.entries(shadow)) {
    if (!entry.pending) continue;
    const [kind, id] = splitKey(key);
    out.push(entry.json === null ? { kind, id, data: null, updatedAt: entry.updatedAt, deleted: true } : { kind, id, data: JSON.parse(entry.json) as Record<string, unknown>, updatedAt: entry.updatedAt });
  }
  return out;
}

/** Whether a record from the server should replace what this device has. */
export function remoteWins(remote: SyncRecord, known: ShadowEntry | undefined): boolean {
  if (!known) return true;
  if (remote.updatedAt > known.updatedAt) return true;
  if (remote.updatedAt < known.updatedAt) return false;
  // Same time: if ours is waiting to be sent, keep ours; otherwise take the server's (it is the one that was kept).
  return !known.pending;
}

export const shadowOf = (record: SyncRecord): ShadowEntry => ({ json: record.deleted || !record.data ? null : stableJson(record.data), updatedAt: record.updatedAt });
