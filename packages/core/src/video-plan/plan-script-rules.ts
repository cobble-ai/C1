/**
 * The script check: deterministic rules over a plan's lines, no model. Each rule is on by default
 * and can be changed per person (stored with the style if one exists, else per device).
 *
 *   connector   a line that starts with "and then", "and", "also" or "plus" (move on with "but" or "therefore")
 *   hookWords   the hook is at most N words (12)
 *   numbers     at most N spoken numbers in the whole script, digits or number words (2)
 *   length      the estimated length is at most N seconds (60)
 *   lineWords   no line is over N words (25)
 */
import { spokenText } from "./plan-gaps";
import type { PlanLine } from "./plan-types";
import { lineLabels } from "./plan-state";

export type ScriptRuleId = "connector" | "hookWords" | "numbers" | "length" | "lineWords";

export const SCRIPT_RULE_IDS: readonly ScriptRuleId[] = ["connector", "hookWords", "numbers", "length", "lineWords"];

export interface ScriptRule {
  readonly on: boolean;
  /** The limit; unused by "connector". */
  readonly limit: number;
}

export type ScriptRules = Readonly<Record<ScriptRuleId, ScriptRule>>;

export const DEFAULT_SCRIPT_RULES: ScriptRules = {
  connector: { on: true, limit: 0 },
  hookWords: { on: true, limit: 12 },
  numbers: { on: true, limit: 2 },
  length: { on: true, limit: 60 },
  lineWords: { on: true, limit: 25 },
};

/** Reads whatever was stored and returns complete rules; anything unreadable falls back to the default. */
export function normalizeScriptRules(raw: unknown): ScriptRules {
  const out: Record<ScriptRuleId, ScriptRule> = { ...DEFAULT_SCRIPT_RULES };
  if (!raw || typeof raw !== "object") return out;
  for (const id of SCRIPT_RULE_IDS) {
    const value = (raw as Record<string, unknown>)[id];
    if (!value || typeof value !== "object") continue;
    const { on, limit } = value as { on?: unknown; limit?: unknown };
    out[id] = {
      on: typeof on === "boolean" ? on : DEFAULT_SCRIPT_RULES[id].on,
      limit: typeof limit === "number" && Number.isFinite(limit) && limit >= 0 ? Math.round(limit) : DEFAULT_SCRIPT_RULES[id].limit,
    };
  }
  return out;
}

export interface ScriptWarning {
  readonly rule: ScriptRuleId;
  /** The line it is on; absent for a whole-script warning (numbers over the limit name the line of the extra number; length has none). */
  readonly lineId?: string;
  /** "Hook", "2": how people read the line's place. */
  readonly label?: string;
  /** One line of plain words. */
  readonly message: string;
  /** True when a rewrite of that one line could fix it. */
  readonly fixable: boolean;
}

/** "10,000" is one number; "2.5" is one number; "don't" is one word. */
const WORD = /\d+(?:\.\d+)?(?![\p{L}\p{N}])|[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu;
const joinThousands = (text: string) => text.replace(/(\d),(?=\d{3}(?!\d))/g, "$1");

/** The spoken words of a line (a number like 2.5 or 10,000 counts as one). */
export function wordsOf(text: string): string[] {
  return joinThousands(spokenText(text)).match(WORD) ?? [];
}

export const countWords = (text: string): number => wordsOf(text).length;

const CONNECTORS = ["and then", "and", "also", "plus"] as const;

/** The connector a line starts with ("and then" before "and"), or null. */
export function startingConnector(text: string): string | null {
  const head = text.trim().toLowerCase().replace(/^[\s"“'‘(….-]+/, "");
  for (const word of CONNECTORS) {
    if (head === word || new RegExp(`^${word}(?![\\p{L}\\p{N}'’])`, "u").test(head)) return word;
  }
  return null;
}

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["hundred", "thousand", "million", "billion"];
const isNumberWord = (w: string) => w in UNITS || TENS.includes(w) || SCALES.includes(w);
/** "no one", "one of", "the one": a pronoun, not a number. */
const ONE_BEFORE = new Set([
  "no", "any", "every", "some", "which", "this", "that", "each", "the", "another", "first", "second", "third", "last", "next", "other",
  "only", "best", "big", "new", "old", "same", "right", "wrong", "good", "bad", "little", "small", "of", "for", "as",
]);
const ONE_AFTER = new Set(["of", "another", "who", "that", "which", "else"]);

export interface SpokenNumber {
  /** As written: "3", "twenty one". */
  readonly text: string;
  /** Index of the line it is in. */
  readonly line: number;
}

/**
 * The spoken numbers in a line: each run of digits, and each run of number words ("twenty one",
 * "three hundred") counts once. "one" as a pronoun ("no one", "one of them") is not a number.
 * Ordinals (first, second) are not numbers here.
 */
export function spokenNumbers(text: string): string[] {
  const found: string[] = [];
  const tokens = joinThousands(text).match(WORD) ?? [];
  const lower = tokens.map((t) => t.toLowerCase().replace(/['’].*$/, ""));
  let run: string[] = [];
  const flush = () => {
    if (run.length) found.push(run.join(" "));
    run = [];
  };
  for (let i = 0; i < tokens.length; i++) {
    const w = lower[i];
    if (/^\d/.test(w)) {
      flush();
      found.push(tokens[i]);
      continue;
    }
    // "twenty-one" splits into two tokens on the hyphen already; "and" inside a run is not handled: "a hundred and five" is two.
    if (isNumberWord(w)) {
      if (w === "one" && run.length === 0 && (ONE_BEFORE.has(lower[i - 1] ?? "") || ONE_AFTER.has(lower[i + 1] ?? ""))) {
        continue;
      }
      // "a hundred", "a thousand": the article leads into the number.
      run.push(tokens[i]);
      continue;
    }
    flush();
  }
  flush();
  return found;
}

export interface CheckScriptInput {
  readonly lines: readonly PlanLine[];
  readonly rules?: ScriptRules;
  /** Estimated length in seconds; the length rule is skipped when absent. */
  readonly seconds?: number;
  /**
   * Prompt 23: each line's length as the radio edit says it is spoken, by line id. A line within its word limit that
   * still runs longer than that many words take at the usual rate gets the same check ("About 4.2 s: long for a
   * first line").
   */
  readonly spokenSeconds?: Readonly<Record<string, number>>;
}

/** Runs the rules and returns the warnings, in script order (whole-script ones last). */
export function checkScript({ lines, rules = DEFAULT_SCRIPT_RULES, seconds, spokenSeconds }: CheckScriptInput): ScriptWarning[] {
  const labels = lineLabels(lines);
  const warnings: ScriptWarning[] = [];
  const spoken = lines.map((l) => spokenText(l.text ?? "").trim());

  lines.forEach((line, i) => {
    const label = labels[i];
    const text = spoken[i];
    if (!text) return;
    if (rules.connector.on) {
      const connector = startingConnector(text);
      if (connector) {
        warnings.push({
          rule: "connector",
          lineId: line.id,
          label,
          message: `Starts with "${connector}". Move on with "but" or "therefore".`,
          fixable: true,
        });
      }
    }
    const count = countWords(text);
    const said = spokenSeconds?.[line.id];
    const slow = (limit: number) => said !== undefined && said > Math.round((limit / 2.7) * 10) / 10;
    if (rules.hookWords.on && line.role === "hook" && count > rules.hookWords.limit) {
      warnings.push({ rule: "hookWords", lineId: line.id, label, message: `The hook is ${count} words. Keep it to ${rules.hookWords.limit} or fewer.`, fixable: true });
    } else if (rules.hookWords.on && line.role === "hook" && slow(rules.hookWords.limit)) {
      warnings.push({ rule: "hookWords", lineId: line.id, label, message: `The hook takes ${said!.toFixed(1)} s to say. Keep it under ${(Math.round((rules.hookWords.limit / 2.7) * 10) / 10).toFixed(1)} s.`, fixable: true });
    }
    if (rules.lineWords.on && count > rules.lineWords.limit) {
      warnings.push({ rule: "lineWords", lineId: line.id, label, message: `This line is ${count} words. Keep each line to ${rules.lineWords.limit} or fewer.`, fixable: true });
    } else if (rules.lineWords.on && line.role !== "hook" && slow(rules.lineWords.limit)) {
      warnings.push({ rule: "lineWords", lineId: line.id, label, message: `This line takes ${said!.toFixed(1)} s to say. Keep each line under ${(Math.round((rules.lineWords.limit / 2.7) * 10) / 10).toFixed(1)} s.`, fixable: true });
    }
  });

  if (rules.numbers.on) {
    let total = 0;
    let firstOver: { lineId: string; label: string } | undefined;
    const examples: string[] = [];
    lines.forEach((line, i) => {
      for (const n of spokenNumbers(spoken[i])) {
        total += 1;
        examples.push(n);
        if (total === rules.numbers.limit + 1) firstOver = { lineId: line.id, label: labels[i] };
      }
    });
    if (total > rules.numbers.limit && firstOver) {
      warnings.push({
        rule: "numbers",
        lineId: firstOver.lineId,
        label: firstOver.label,
        message: `The script says ${total} numbers (${examples.slice(0, 4).join(", ")}${examples.length > 4 ? ", …" : ""}). Keep it to ${rules.numbers.limit} or fewer.`,
        fixable: true,
      });
    }
  }

  if (rules.length.on && seconds !== undefined && seconds > rules.length.limit) {
    warnings.push({ rule: "length", message: `The script runs about ${Math.round(seconds)} seconds. Over ${rules.length.limit} loses people.`, fixable: false });
  }
  return warnings;
}

