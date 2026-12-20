import { execFile } from "node:child_process";
import { createDecipheriv, pbkdf2Sync } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The person's Instagram login from Chrome, for ONE request, after they said yes in the editor (prompt 19).
 *
 * Mac only: Chrome keeps its cookies in a SQLite file, encrypted with a key in the login keychain ("Chrome Safe
 * Storage"). macOS asks the person before giving that key to Cobble, so there are two yeses: the editor's question and
 * the keychain's. The copy of the cookie file is deleted at once; the cookies are returned as one Cookie header,
 * never written, logged or kept. On Windows Chrome binds its cookies to Chrome itself, so this returns null there.
 *
 * NOT TESTED against a real signed-in Chrome in prompt 19's run (it needs the person's yes).
 */

function keychainPassword(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("security", ["find-generic-password", "-w", "-s", "Chrome Safe Storage"], { timeout: 60_000 }, (error, stdout) => {
      resolve(error ? null : stdout.trim() || null);
    });
  });
}

/** Decrypts one Chrome cookie value (v10 on a Mac). Newer Chrome puts a 32-byte hash of the host in front. */
export function decryptChromeValue(encrypted: Buffer, key: Buffer, dbVersion: number): string | null {
  if (encrypted.length < 4 || encrypted.subarray(0, 3).toString() !== "v10") return null;
  try {
    const decipher = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
    let plain = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
    if (dbVersion >= 24) plain = plain.subarray(32);
    return plain.toString("utf8");
  } catch {
    return null;
  }
}

export function chromeKey(password: string): Buffer {
  return pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
}

/** A Cookie header for instagram.com from Chrome's default profile, or null. */
export async function readChromeInstagramLogin(home = homedir()): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  const source = join(home, "Library/Application Support/Google/Chrome/Default/Cookies");
  const dir = await mkdtemp(join(tmpdir(), "cobble-ig-"));
  const copy = join(dir, "c.sqlite");
  try {
    await copyFile(source, copy);
    const password = await keychainPassword();
    if (!password) return null;
    const key = chromeKey(password);
    const sqlite = (await import("node:sqlite")) as unknown as {
      DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => { prepare(sql: string): { all(): Record<string, unknown>[] }; close(): void };
    };
    const db = new sqlite.DatabaseSync(copy, { readOnly: true });
    try {
      let version = 0;
      try {
        version = Number(db.prepare("SELECT value FROM meta WHERE key = 'version'").all()[0]?.value ?? 0);
      } catch {
        version = 0;
      }
      const rows = db.prepare("SELECT name, value, encrypted_value FROM cookies WHERE host_key = '.instagram.com' OR host_key = 'www.instagram.com'").all();
      const pairs: string[] = [];
      for (const row of rows) {
        const name = String(row.name ?? "");
        if (!/^[A-Za-z0-9_\-]+$/.test(name)) continue;
        const value = String(row.value ?? "") || decryptChromeValue(Buffer.from(row.encrypted_value as Uint8Array), key, version) || "";
        if (value && !/[;\r\n]/.test(value)) pairs.push(`${name}=${value}`);
      }
      return pairs.length ? pairs.join("; ") : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
