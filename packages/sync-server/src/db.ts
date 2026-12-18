import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import pg from "pg";

/**
 * One small SQL surface over SQLite (node:sqlite, the default) or Postgres (when DATABASE_URL starts with
 * postgres:// or postgresql://). Queries are written with `?` placeholders and double-quoted names, which both
 * understand; Postgres gets `$1, $2, …` in their place. `native` is handed to Better Auth, which takes either directly.
 */
export interface Sql {
  readonly dialect: "sqlite" | "postgres";
  all<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  run(text: string, params?: unknown[]): Promise<number>;
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
}

export interface Database extends Sql {
  readonly native: DatabaseSync | pg.Pool;
  close(): Promise<void>;
}

const toPg = (text: string) => {
  let n = 0;
  return text.replace(/\?/g, () => `$${++n}`);
};

function sqliteDatabase(file: string): Database {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  let queue: Promise<unknown> = Promise.resolve();
  const base = {
    dialect: "sqlite" as const,
    async all<T>(text: string, params: unknown[] = []) {
      return db.prepare(text).all(...(params as never[])) as T[];
    },
    async run(text: string, params: unknown[] = []) {
      return Number(db.prepare(text).run(...(params as never[])).changes);
    },
  };
  return {
    ...base,
    native: db,
    // Transactions run one at a time. Every query inside is synchronous underneath, so nothing else interleaves.
    tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
      const run = queue.then(async () => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const inner: Sql = { ...base, tx: (next) => next(inner) };
          const value = await fn(inner);
          db.exec("COMMIT");
          return value;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      });
      queue = run.catch(() => undefined);
      return run;
    },
    async close() {
      db.close();
    },
  };
}

function postgresDatabase(url: string): Database {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const over = (client: pg.Pool | pg.PoolClient): Omit<Sql, "tx"> => ({
    dialect: "postgres",
    async all<T>(text: string, params: unknown[] = []) {
      return (await client.query(toPg(text), params)).rows as T[];
    },
    async run(text: string, params: unknown[] = []) {
      return (await client.query(toPg(text), params)).rowCount ?? 0;
    },
  });
  return {
    ...over(pool),
    native: pool,
    async tx<T>(fn: (sql: Sql) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const inner: Sql = { ...over(client), tx: (next) => next(inner) };
        const value = await fn(inner);
        await client.query("COMMIT");
        return value;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

/** `DATABASE_URL`: a postgres:// address, a file path (or file:path), or :memory:. Default: ./data/cobble-sync.sqlite */
export function openDatabase(url: string | undefined): Database {
  const value = (url ?? "").trim();
  if (/^postgres(ql)?:\/\//i.test(value)) return postgresDatabase(value);
  const file = value.replace(/^file:/, "") || "./data/cobble-sync.sqlite";
  return sqliteDatabase(file);
}
