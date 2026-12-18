import type { Database, Sql } from "./db";
import { KINDS, LIMITS, type Kind, type SyncRecord } from "./validate";

/**
 * Records per user, last write wins by updatedAt. A write that loses comes back with the record that won. The version
 * a write replaces goes to sync_history and is kept for HISTORY_DAYS, then purged.
 *
 * `rev` is a per-user change counter set by the server, so a pull asks "what changed since rev N" and never misses a
 * record whose (client-made) updatedAt is older than one it has already seen.
 */
export const HISTORY_DAYS = 30;
export const HISTORY_MS = HISTORY_DAYS * 24 * 60 * 60 * 1000;

export interface StoredRecord extends SyncRecord {
  rev: number;
}

export type PutResult =
  | { status: "applied"; record: StoredRecord }
  | { status: "stale"; record: StoredRecord }
  | { status: "refused"; error: string };

interface Row {
  kind: string;
  id: string;
  data: string | null;
  updated_at: number | string;
  deleted: number | string;
  rev: number | string;
}

const fromRow = (row: Row): StoredRecord => ({
  kind: row.kind as Kind,
  id: row.id,
  data: row.data === null ? null : (JSON.parse(row.data) as Record<string, unknown>),
  updatedAt: Number(row.updated_at),
  rev: Number(row.rev),
  ...(Number(row.deleted) ? { deleted: true } : {}),
});

export async function migrate(db: Database): Promise<void> {
  const serial = db.dialect === "postgres" ? "BIGSERIAL PRIMARY KEY" : "INTEGER PRIMARY KEY AUTOINCREMENT";
  const statements = [
    `CREATE TABLE IF NOT EXISTS "sync_record" (
      "user_id" TEXT NOT NULL, "kind" TEXT NOT NULL, "id" TEXT NOT NULL, "data" TEXT,
      "updated_at" BIGINT NOT NULL, "deleted" INTEGER NOT NULL DEFAULT 0, "rev" BIGINT NOT NULL,
      PRIMARY KEY ("user_id", "kind", "id"))`,
    `CREATE INDEX IF NOT EXISTS "sync_record_rev" ON "sync_record" ("user_id", "rev")`,
    `CREATE TABLE IF NOT EXISTS "sync_history" (
      "seq" ${serial}, "user_id" TEXT NOT NULL, "kind" TEXT NOT NULL, "id" TEXT NOT NULL, "data" TEXT,
      "updated_at" BIGINT NOT NULL, "deleted" INTEGER NOT NULL DEFAULT 0, "replaced_at" BIGINT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS "sync_history_user" ON "sync_history" ("user_id", "kind", "id")`,
    `CREATE INDEX IF NOT EXISTS "sync_history_replaced" ON "sync_history" ("replaced_at")`,
  ];
  for (const statement of statements) await db.run(statement);
}

export class SyncStore {
  constructor(private readonly db: Database) {}

  /** Everything of this user's that changed after `since` (a rev), oldest change first. */
  async list(userId: string, since = 0, limit = 500): Promise<{ records: StoredRecord[]; cursor: number; more: boolean }> {
    const rows = await this.db.all<Row>(
      `SELECT "kind", "id", "data", "updated_at", "deleted", "rev" FROM "sync_record" WHERE "user_id" = ? AND "rev" > ? ORDER BY "rev" LIMIT ?`,
      [userId, since, limit + 1],
    );
    const more = rows.length > limit;
    const records = rows.slice(0, limit).map(fromRow);
    return { records, cursor: records.length ? records[records.length - 1].rev : since, more };
  }

  async put(userId: string, record: SyncRecord, now = Date.now()): Promise<PutResult> {
    return this.db.tx((sql) => this.putIn(sql, userId, record, now));
  }

  private async putIn(sql: Sql, userId: string, record: SyncRecord, now: number): Promise<PutResult> {
    const [existing] = await sql.all<Row>(
      `SELECT "kind", "id", "data", "updated_at", "deleted", "rev" FROM "sync_record" WHERE "user_id" = ? AND "kind" = ? AND "id" = ?`,
      [userId, record.kind, record.id],
    );
    if (existing && record.updatedAt <= Number(existing.updated_at)) return { status: "stale", record: fromRow(existing) };
    if (!existing) {
      const [{ n }] = await sql.all<{ n: number | string }>(`SELECT COUNT(*) AS "n" FROM "sync_record" WHERE "user_id" = ? AND "kind" = ?`, [userId, record.kind]);
      if (Number(n) >= LIMITS.recordsPerKind[record.kind]) return { status: "refused", error: `You have the most ${record.kind} records sync keeps (${LIMITS.recordsPerKind[record.kind]}).` };
    }
    const [{ top }] = await sql.all<{ top: number | string | null }>(`SELECT MAX("rev") AS "top" FROM "sync_record" WHERE "user_id" = ?`, [userId]);
    const rev = Number(top ?? 0) + 1;
    const data = record.deleted ? null : JSON.stringify(record.data);
    const deleted = record.deleted ? 1 : 0;
    if (existing) {
      await sql.run(
        `INSERT INTO "sync_history" ("user_id", "kind", "id", "data", "updated_at", "deleted", "replaced_at") VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [userId, existing.kind, existing.id, existing.data, Number(existing.updated_at), Number(existing.deleted), now],
      );
      await sql.run(
        `UPDATE "sync_record" SET "data" = ?, "updated_at" = ?, "deleted" = ?, "rev" = ? WHERE "user_id" = ? AND "kind" = ? AND "id" = ?`,
        [data, record.updatedAt, deleted, rev, userId, record.kind, record.id],
      );
    } else {
      await sql.run(
        `INSERT INTO "sync_record" ("user_id", "kind", "id", "data", "updated_at", "deleted", "rev") VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [userId, record.kind, record.id, data, record.updatedAt, deleted, rev],
      );
    }
    return { status: "applied", record: { ...record, data: record.deleted ? null : record.data, rev } };
  }

  /** The versions a record replaced, newest first. */
  async history(userId: string, kind: Kind, id: string): Promise<Array<SyncRecord & { replacedAt: number }>> {
    const rows = await this.db.all<Row & { replaced_at: number | string }>(
      `SELECT "kind", "id", "data", "updated_at", "deleted", 0 AS "rev", "replaced_at" FROM "sync_history" WHERE "user_id" = ? AND "kind" = ? AND "id" = ? ORDER BY "seq" DESC`,
      [userId, kind, id],
    );
    return rows.map((row) => {
      const { rev: _rev, ...rest } = fromRow(row);
      return { ...rest, replacedAt: Number(row.replaced_at) };
    });
  }

  /** Drop replaced versions older than `maxAgeMs`. Returns how many went. */
  async purgeHistory(now = Date.now(), maxAgeMs = HISTORY_MS): Promise<number> {
    return this.db.run(`DELETE FROM "sync_history" WHERE "replaced_at" < ?`, [now - maxAgeMs]);
  }

  /** Everything this user has, as plain JSON. */
  async export(userId: string): Promise<{ records: SyncRecord[]; history: Array<SyncRecord & { replacedAt: number }> }> {
    const records = (await this.db.all<Row>(`SELECT "kind", "id", "data", "updated_at", "deleted", "rev" FROM "sync_record" WHERE "user_id" = ? ORDER BY "kind", "id"`, [userId])).map(fromRow);
    const historyRows = await this.db.all<Row & { replaced_at: number | string }>(
      `SELECT "kind", "id", "data", "updated_at", "deleted", 0 AS "rev", "replaced_at" FROM "sync_history" WHERE "user_id" = ? ORDER BY "seq"`,
      [userId],
    );
    return {
      records: records.map(({ rev: _rev, ...rest }) => rest),
      history: historyRows.map((row) => {
        const { rev: _rev, ...rest } = fromRow(row);
        return { ...rest, replacedAt: Number(row.replaced_at) };
      }),
    };
  }

  /** Remove every record and every kept version of this user's. */
  async removeUser(sql: Sql, userId: string): Promise<void> {
    await sql.run(`DELETE FROM "sync_record" WHERE "user_id" = ?`, [userId]);
    await sql.run(`DELETE FROM "sync_history" WHERE "user_id" = ?`, [userId]);
  }

  async counts(userId: string): Promise<Record<Kind, number>> {
    const rows = await this.db.all<{ kind: string; n: number | string }>(`SELECT "kind", COUNT(*) AS "n" FROM "sync_record" WHERE "user_id" = ? GROUP BY "kind"`, [userId]);
    const out = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<Kind, number>;
    for (const row of rows) out[row.kind as Kind] = Number(row.n);
    return out;
  }
}
