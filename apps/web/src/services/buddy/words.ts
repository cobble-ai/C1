/** Comparing words, for the memory and the ideas (prompt 26): plain, local, no model. */

/** Words that carry no fact of their own: a line may add these around what the person said. */
const SMALL = new Set(("a an the and or but so of to in on at for from with by as is are was were be been being am have has had do does did you your yours yourself i me my mine myself we us our ours it its this that these those " +
  "there here then than too very just also about into out up down off over after before while when who what which how why if not no re ve ll d s t m don doesn didn isn aren wasn weren won can cant").split(" "));

export const fold = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

/** Every word, lower case, apostrophes split off ("carl's" → carl, s). */
export const allWords = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * "Not right now", "Skip", "no", "-": an answer that says nothing about the person, so it is never kept as a fact.
 * Only when that is the whole answer: "No money left in March" and "nothing worked until Tuesday" are answers.
 */
const NON_ANSWER = /^(?:(?:no|nope|nah|not?|ok|okay|hm+|um+)[ ,]*)*(?:skip(?: (?:it|this|that|for now))?|later|maybe later|pass|none(?: of (?:these|those|them))?|nothing(?: (?:yet|much|really|new|special|comes to mind))?|never ?mind|not (?:right now|now|today|yet|really|sure|this (?:week|time|one)|for me|that i know of|applicable)|no (?:thanks?|thank you|idea|answer|comment)|(?:i )?(?:do not|don't|dont) (?:know|want to (?:say|answer))|idk|dunno|not? ?sure|n ?a|na|something else|type it|)$/;
export function isNonAnswer(text: string): boolean {
  const plain = fold(text).replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
  return !/[\p{L}\p{N}]/u.test(plain) || NON_ANSWER.test(plain);
}

/** A light stem: keeps, keep; shipped, ship; DMing, DMs. Good enough to match someone's own words to themselves. */
export function stem(word: string): string {
  if (/\d/.test(word) || word.length < 4) return word.replace(/^(dm|pr|ai)s$/, "$1");
  let out = word.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "");
  if (out.length < 2) out = word;
  return out.replace(/(.)\1$/, "$1").replace(/e$/, "");
}

/** The words that say something, stemmed. */
export const contentWords = (text: string): string[] => allWords(text).filter((word) => !SMALL.has(word)).map(stem);

/** How much of the shorter text's words the other one has too, 0 to 1. */
export function overlap(a: string, b: string): number {
  return overlapOf(new Set(contentWords(a)), new Set(contentWords(b)));
}
export function overlapOf(x: ReadonlySet<string | number>, y: ReadonlySet<string | number>): number {
  if (!x.size || !y.size) return 0;
  const shared = [...x].filter((word) => y.has(word)).length;
  return shared / Math.min(x.size, y.size);
}

/** FNV-1a: what is kept of a deleted line, so it can be recognised without keeping its words. */
export function hashWord(word: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) hash = Math.imul(hash ^ word.charCodeAt(i), 0x01000193) >>> 0;
  return hash;
}

/** The longest run of words `text` shares with `other`, as the words, when it is at least `min` long. */
export function sharedRun(text: string, other: string, min = 5): string | null {
  const mine = allWords(text);
  const theirs = ` ${allWords(other).join(" ")} `;
  let best: string[] = [];
  for (let i = 0; i + min <= mine.length; i++) {
    let end = i + Math.max(min, best.length + 1);
    while (end <= mine.length && theirs.includes(` ${mine.slice(i, end).join(" ")} `)) {
      best = mine.slice(i, end);
      end += 1;
    }
  }
  return best.length ? best.join(" ") : null;
}

const NUMBER_WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", hundred: "100", thousand: "1000", million: "1000000" };
/** The numbers in a text, written the same way: "1,000", "1K" and "4×" become 1000, 1000 and 4. */
export function numbersIn(text: string, words = false): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?([kKmM](?![\p{L}])|)/gu)) {
    const value = Number(match[1].replace(/,/g, "")) * (/k/i.test(match[2]) ? 1e3 : /m/i.test(match[2]) ? 1e6 : 1);
    if (Number.isFinite(value)) out.push(String(+value.toFixed(3)));
  }
  if (words) for (const word of allWords(text)) if (NUMBER_WORDS[word]) out.push(NUMBER_WORDS[word]);
  return out;
}
