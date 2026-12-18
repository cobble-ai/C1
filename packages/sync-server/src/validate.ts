/**
 * What the sync server will keep. Three kinds only: styles, trial sets (with their results) and inspiration cards.
 * Anything else is refused, and every record has a size cap. Video is never accepted: an inspiration card keeps its
 * card and link only, and no string may carry a file (data: or blob: addresses, or anything over the string cap).
 */

export const KINDS = ["style", "trial", "inspiration"] as const;
export type Kind = (typeof KINDS)[number];

export interface SyncRecord {
  kind: Kind;
  id: string;
  data: Record<string, unknown> | null;
  updatedAt: number;
  deleted?: boolean;
}

export const LIMITS = {
  /** Bytes of JSON per record, by kind. */
  recordBytes: { style: 32_000, trial: 128_000, inspiration: 16_000 } as Record<Kind, number>,
  /** Records a user may keep, by kind (deleted ones count, so the table cannot grow without bound). */
  recordsPerKind: { style: 200, trial: 300, inspiration: 600 } as Record<Kind, number>,
  /** Records in one push. */
  batch: 100,
  /** Bytes in one request body. */
  bodyBytes: 1_000_000,
  /** Any one string inside a record. Long enough for a note, far too short for a file. */
  stringChars: 4_000,
  idChars: 128,
  depth: 8,
};

const ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Top-level fields each kind may have. Anything else is refused, so nothing rides along unseen. */
const FIELDS: Record<Kind, readonly string[]> = {
  style: ["id", "name", "values", "basis", "sources", "preferences", "createdAt", "updatedAt"],
  trial: ["id", "projectId", "name", "factors", "cells", "results", "createdAt", "savedAt", "files"],
  inspiration: ["id", "kind", "name", "url", "note", "addedAt", "status", "notes", "card", "edited"],
};

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

function walk(value: unknown, depth: number): string | null {
  if (depth > LIMITS.depth) return "nested too deeply";
  if (typeof value === "string") {
    if (value.length > LIMITS.stringChars) return "has a text value that is too long";
    if (/^\s*(data|blob|file):/i.test(value)) return "carries a file, which sync does not keep";
    return null;
  }
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    if (typeof value === "number" && !Number.isFinite(value)) return "has a number that is not finite";
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const problem = walk(item, depth + 1);
      if (problem) return problem;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") return "has a field name that is not allowed";
      const problem = walk(item, depth + 1);
      if (problem) return problem;
    }
    return null;
  }
  return "has a value that is not JSON";
}

function checkKindData(kind: Kind, data: Record<string, unknown>): string | null {
  for (const key of Object.keys(data)) if (!FIELDS[kind].includes(key)) return `has a field sync does not keep: ${key}`;
  if (kind === "style") {
    if (typeof data.name !== "string" || typeof data.values !== "object" || data.values === null) return "is not a style";
  } else if (kind === "trial") {
    if (typeof data.name !== "string" || !Array.isArray(data.factors) || !Array.isArray(data.cells)) return "is not a trial set";
  } else {
    if (data.kind !== "video" && data.kind !== "link") return "is not an inspiration card";
    if (data.url !== undefined) {
      if (typeof data.url !== "string") return "has a link that is not text";
      let url: URL;
      try {
        url = new URL(data.url);
      } catch {
        return "has a link that is not a web address";
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") return "has a link that is not a web address";
      if (url.username || url.password) return "has a link with a login in it";
    }
  }
  return null;
}

/** Check one record from a client. The data's own id must match the record's id. */
export function checkRecord(raw: unknown): Checked<SyncRecord> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: "A record must be an object." };
  const input = raw as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!["kind", "id", "data", "updatedAt", "deleted"].includes(key)) return { ok: false, error: `A record has a field sync does not keep: ${key}.` };
  }
  const kind = input.kind;
  if (typeof kind !== "string" || !(KINDS as readonly string[]).includes(kind)) return { ok: false, error: "Sync keeps styles, trial sets and inspiration cards only." };
  const id = input.id;
  if (typeof id !== "string" || !ID.test(id)) return { ok: false, error: "A record needs a short id." };
  const updatedAt = input.updatedAt;
  if (typeof updatedAt !== "number" || !Number.isSafeInteger(updatedAt) || updatedAt <= 0) return { ok: false, error: "A record needs a time." };
  const deleted = input.deleted === true;
  if (input.deleted !== undefined && typeof input.deleted !== "boolean") return { ok: false, error: "deleted must be true or false." };
  if (deleted) return { ok: true, value: { kind: kind as Kind, id, data: null, updatedAt, deleted: true } };
  const data = input.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { ok: false, error: "A record needs its data." };
  const bytes = Buffer.byteLength(JSON.stringify(data), "utf8");
  if (bytes > LIMITS.recordBytes[kind as Kind]) return { ok: false, error: `That ${kind} is too large to sync (${bytes} bytes).` };
  if ((data as Record<string, unknown>).id !== id) return { ok: false, error: "The data's id does not match the record." };
  const problem = walk(data, 0) ?? checkKindData(kind as Kind, data as Record<string, unknown>);
  if (problem) return { ok: false, error: `That ${kind} ${problem}.` };
  return { ok: true, value: { kind: kind as Kind, id, data: data as Record<string, unknown>, updatedAt } };
}
