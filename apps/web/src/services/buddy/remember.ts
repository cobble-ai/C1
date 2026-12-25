/**
 * The rules for saving a line (prompt 26, part 1): only what they said, sensitive things only when they say "remember
 * that", a deleted line never by itself. Pure, so each rule has a test; the store is memory.ts.
 */
import type { TheirMessage } from "./their-words";
import { allWords, contentWords, fold, isNonAnswer, numbersIn } from "./words";
import { askedToRemember, sensitiveKind, type Sensitive } from "./sensitive";

/** Words that change what a sentence claims: a line that drops one says something they did not. */
const HEDGES: Array<[RegExp, RegExp, string]> = [
  [/\b(not|never|no|n't|dont|didnt|cant|wont|isnt)\b|n't\b/, /\b(not|never|no|without|dont|didnt|cant|wont|isnt)\b|n't\b/, "not"],
  [/\b(might|maybe|perhaps|probably|possibly)\b/, /\b(might|maybe|perhaps|probably|possibly)\b/, "might"],
  [/\b(want|wanna|hope|hoping|wish)\b/, /\b(want|wants|hope|hoping|wish)\b/, "want"],
  [/\b(thinking (of|about)|considering|planning|plan to|going to|gonna|about to)\b/, /\b(thinking|considering|planning|plan|going|gonna|about to)\b/, "thinking about"],
  [/\b(almost|nearly)\b/, /\b(almost|nearly)\b/, "almost"],
  [/\b(if|would|could)\b/, /\b(if|would|could)\b/, "if"],
];
const NO = /^(no|nope|nah|not yet|not really|none|nothing|never|skip)\b/i;

export type Checked =
  | { ok: true; asked: boolean }
  | { ok: false; why: "not-said" | "added" | "changed" | "sensitive"; words?: string; kind?: Sensitive | "marked" };

export function checkRemember(input: { said: string; line: string; kind: "life" | "preference"; sensitive?: boolean }, messages: readonly TheirMessage[]): Checked {
  const said = fold(input.said).replace(/^["“'”]+|["“'”]+$/g, "");
  const at = messages.findIndex((message) => said.length >= 2 && ` ${allWords(message.text).join(" ")} `.includes(` ${allWords(said).join(" ")} `));
  if (at < 0 || !allWords(said).length) return { ok: false, why: "not-said" };
  const message = messages[at];
  // An answer means what it does together with its question; a "no" on its own is never a fact to keep.
  const source = message.question ? `${message.question} ${input.said}` : input.said;
  if (isNonAnswer(message.text) || (message.question && NO.test(message.text.trim()))) return { ok: false, why: "changed", words: "no" };
  const known = new Set(contentWords(source));
  const added = allWords(input.line).filter((word) => !known.has(contentWords(word)[0] ?? "") && contentWords(word).length > 0);
  if (added.length) return { ok: false, why: "added", words: [...new Set(added)].slice(0, 5).join(", ") };
  const numbers = new Set(numbersIn(source, true));
  const invented = numbersIn(input.line, true).filter((n) => !numbers.has(n));
  if (invented.length) return { ok: false, why: "added", words: invented.join(", ") };
  const plainLine = fold(input.line);
  for (const [inQuote, inLine, name] of HEDGES) if (inQuote.test(said) && !inLine.test(plainLine)) return { ok: false, why: "changed", words: name };
  // Said with the thing itself, or straight after it.
  const asked = messages.slice(at, at + 2).some((item) => askedToRemember(item.text));
  const kind = sensitiveKind(input.said) ?? sensitiveKind(input.line) ?? (input.sensitive ? "marked" as const : null);
  // "Never use the word hustle" is about the videos; only the health, money and relationship words hold it back.
  if (kind && !asked && !(input.kind === "preference" && kind === "someone-else")) return { ok: false, why: "sensitive", kind };
  return { ok: true, asked };
}
