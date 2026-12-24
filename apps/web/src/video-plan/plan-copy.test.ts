import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { PlanDecision } from "@openreel/core";
import { questionText } from "../components/video-plan/cut/cut-words";

/**
 * Copy rules for the plan screens (prompt 11, part 9), checked on the strings themselves: every string a plan file
 * passes to t() has a key in all six locales, none says "take" or "takes" (it is "clips" or "footage"), none has an
 * exclamation mark (in any language), and a heading or a question is at most 14 words. The files are read as text, so a
 * new string is covered the moment it is written.
 */
const here = dirname(fileURLToPath(import.meta.url));
const webSrc = join(here, "..");
const localeDir = join(here, "../../../../packages/i18n/src");
const LOCALES = ["en", "zh-CN", "cs", "fr", "tr", "vi"] as const;
const locale = (name: string) => JSON.parse(readFileSync(join(localeDir, `${name}.json`), "utf8")) as Record<string, string>;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\./.test(name) ? [path] : [];
  });
}

const FILES = [
  ...walk(join(webSrc, "components/video-plan")),
  ...walk(join(webSrc, "video-plan")),
].filter((file) => !/\/NewVideoScreen\.tsx$/.test(file));

/** The literal first argument of every t("...") call. */
function literalKeys(source: string): string[] {
  const keys: string[] = [];
  const pattern = /\bt\(\s*"((?:[^"\\]|\\.)*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) keys.push(JSON.parse(`"${match[1]}"`));
  return keys;
}

const KEYS = [...new Set(FILES.flatMap((file) => literalKeys(readFileSync(file, "utf8"))))].sort();
/** A placeholder counts as one word, whatever it is replaced with. */
const wordCount = (text: string) => text.replace(/\{\w+\}/g, "x").split(/\s+/).filter(Boolean).length;

describe("plan screens copy", () => {
  it("finds the strings", () => {
    expect(FILES.length).toBeGreaterThan(20);
    expect(KEYS.length).toBeGreaterThan(200);
  });

  it("has every string in all six locales", () => {
    for (const name of LOCALES) {
      const dictionary = locale(name);
      const missing = KEYS.filter((key) => !(key in dictionary));
      expect(missing, `${name} is missing keys`).toEqual([]);
    }
  });

  it("never says take or takes, in what the person reads", () => {
    const offenders = KEYS.filter((key) => /\btakes?\b/i.test(key));
    expect(offenders).toEqual([]);
    const english = locale("en");
    expect(KEYS.filter((key) => /\btakes?\b/i.test(english[key] ?? ""))).toEqual([]);
  });

  it("has no exclamation marks, in any language", () => {
    for (const name of LOCALES) {
      const dictionary = locale(name);
      const offenders = KEYS.filter((key) => /[!！]/.test(dictionary[key] ?? ""));
      expect(offenders, `${name} has exclamation marks`).toEqual([]);
    }
  });

  it("keeps a question at 14 words or fewer", () => {
    const questions = KEYS.filter((key) => key.trim().endsWith("?"));
    expect(questions.length).toBeGreaterThan(3);
    expect(questions.filter((key) => wordCount(key) > 14)).toEqual([]);
  });

  it("keeps every build question at 14 words or fewer, with the longest names filled in", () => {
    const t = (key: string, vars: Record<string, string | number> = {}) => key.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ""));
    for (const kind of ["picture-longer", "picture-shorter", "choose-clip"]) {
      for (const name of ["screen recording", "B-roll", "clip"]) {
        const decision = { id: "d", lineId: "L1", kind, question: "", options: [], params: { line: "End", name, seconds: "12.5" } } as unknown as PlanDecision;
        const words = questionText(t, decision).split(/\s+/).filter(Boolean).length;
        expect(words, `${kind} / ${name}`).toBeLessThanOrEqual(14);
      }
    }
  });

  it("keeps a heading at 14 words or fewer", () => {
    // Headings are the strings used inside h1 / h2 / h3 elements and the screens' titles.
    const headings = new Set<string>();
    for (const file of FILES) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/g)) for (const key of literalKeys(match[1])) headings.add(key);
    }
    expect(headings.size).toBeGreaterThan(8);
    expect([...headings].filter((key) => wordCount(key) > 14)).toEqual([]);
  });

  it("says what to do next in an error", () => {
    // Each message that says something went wrong ends with a way forward. The two "The cut was not built" strings are
    // the first half of a card that goes on with the reason and "Try again, or go back to the plan." (checked in e2e).
    const firstHalves = new Set(["The cut was not built.", "The cut was not built"]);
    const messages = KEYS.filter((key) => /\b(could not|was not|did not|is no longer|not in the list|not one of)\b/.test(key) && !/\{/.test(key) && !firstHalves.has(key));
    expect(messages.length).toBeGreaterThan(5);
    const nextStep = /(try again|pick|reopen|look at|make one|go back|connect|wait|add|nothing was changed|open|by hand)/i;
    expect(messages.filter((message) => !nextStep.test(message))).toEqual([]);
  });
});
