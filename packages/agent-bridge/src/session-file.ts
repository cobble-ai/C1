import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * How the parts of a running `pnpm cobble` find each other: the companion
 * writes this file, the editor's dev server and the agents' connectors read
 * it. Readable by this user only. It is removed when Cobble stops.
 */
export interface CobbleSession {
  token: string;
  bridgePort: number;
  editorUrl: string;
  pid: number;
}

export function writeSession(file: string, session: CobbleSession): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // Written beside it and moved over, so a reader never sees half a file.
  const next = `${file}.${process.pid}`;
  writeFileSync(next, JSON.stringify(session), { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, file);
}

export function readSession(file: string): CobbleSession | null {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as Partial<CobbleSession>;
    if (typeof value.token !== "string" || typeof value.bridgePort !== "number") return null;
    return value as CobbleSession;
  } catch {
    return null;
  }
}

export function removeSession(file: string): void {
  rmSync(file, { force: true });
}

export const SKILL_NAME = "cobble-first-cut";

/** Which agents have the playbook installed, for the first-run screen. */
export function installedSkills(home = homedir()): string[] {
  const places: Array<[string, string]> = [
    ["Claude Code", join(home, ".claude", "skills", SKILL_NAME, "SKILL.md")],
    ["Codex", join(home, ".agents", "skills", SKILL_NAME, "SKILL.md")],
    ["Cursor", join(home, ".cursor", "skills", SKILL_NAME, "SKILL.md")],
  ];
  return places.filter(([, file]) => existsSync(file)).map(([name]) => name);
}
