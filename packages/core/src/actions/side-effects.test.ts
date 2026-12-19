import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A module that registers action handlers when it is imported must be listed in package.json "sideEffects", or a
 * production build drops the import and the actions are "Unknown action type" there (it happened to plan/* actions:
 * the dev server keeps every import, so only the built site broke).
 */
const pkg = fileURLToPath(new URL("../../", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

const toRegExp = (glob: string) =>
  new RegExp(`^${glob.replace(/^\.\//, "").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*")}$`);

describe("side-effect modules", () => {
  it("every module that registers handlers on import is kept by the production build", () => {
    const globs = (JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")) as { sideEffects: string[] }).sideEffects.map(toRegExp);
    const registering = files(join(pkg, "src"))
      .filter((file) => /^(?:for \(.*\) )?registerActionHandlers?\(/m.test(readFileSync(file, "utf8")))
      .map((file) => relative(pkg, file));
    expect(registering.length).toBeGreaterThan(0);
    expect(registering.filter((file) => !globs.some((glob) => glob.test(file)))).toEqual([]);
  });
});
