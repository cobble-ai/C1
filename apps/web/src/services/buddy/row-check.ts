/**
 * An idea on Home is a question to the person (prompt 30): 8 words at most, never a command, answered in a few words.
 * Checked here whoever wrote it, with kinds of answer to tap that never guess what theirs is.
 */
import type { Idea, Known } from "./ideas";
import { allWords, contentWords, fold, overlap, stem } from "./words";

export const ROW_WORDS = 8;
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean);
const OPENS = /^(?:who|who's|what|what's|when|where|where's|which|why|how|how's|is|are|was|were|do|does|did|has|have|had|can|could|will|would|should|any|got)\b/;

/** What is wrong with the question's shape, or null. The same rule for Cobble's own questions and the agent's. */
export function shapeProblem(question: string): string | null {
  const asked = question.trim();
  if (words(asked).length > ROW_WORDS) return `“${asked}” is ${words(asked).length} words. Ask it in at most ${ROW_WORDS}.`;
  if (!asked.endsWith("?") || (asked.match(/[.?!]/g) ?? []).length > 1) return `“${asked}” is not one question. Ask one thing, ending in “?”.`;
  if (!OPENS.test(fold(asked))) return `“${asked}” doesn't start like a question. Start with who, what, when, where, which, how, is, did or could: never a command.`;
  return null;
}

const list = (text: string) => text.split(" ").flatMap((word) => [word, stem(word)]);
/** Words any question may use: they say nothing about this person. */
const EVERYDAY = new Set(list(
  "who what when where which why how could would should might can will want make made build film show tell told say said ask asked think thought feel find found learn learned try need use give take help start stop finish keep change changed break broke broken happen happened go went come surprise surprised annoy stick stuck work wrong right well better best worst good bad hard easy small tiny little big quick short first last next new old " +
  "thing something anything nothing someone somebody anyone anybody everyone people person friend stranger customer user viewer family day week month today yesterday morning lately recently now time year minute second hour one two three part bit side way reason idea video story clip camera moment place question answer word lesson mistake " +
  "different same still ever never always again already else other else most least more less real honest funny weird boring proud glad sorry happy mind see saw look like hear meet far long today this your yourself you get got"));
/** Kinds of answer: never an answer. */
const KINDS = new Set(list(
  "yes no not sure maybe a an the my me one some none nobody nothing both neither friend family customer user stranger someone else somebody i know don't myself team boss teacher neighbour neighbor flatmate at home work school online outside in person " +
  "good bad funny sad small big new old easy hard fast slow today this week last month long ago recently before after first idea thing person place tool feeling mistake fix win loss question complaint thanks praise bug people way it went well badly okay still going finished did didn't was wasn't is isn't happy annoyed quiet loud message email call face to on by"));

/** A row from the agent, against what is known. The words are for the agent: what is wrong and what to do. */
export function rowProblem(ask: unknown, known: Known, existing: readonly Idea[] = []): string | null {
  const { question, answers } = (typeof ask === "object" && ask ? ask : {}) as { question?: unknown; answers?: unknown };
  const asked = typeof question === "string" ? question.replace(/\s+/g, " ").trim() : "";
  if (!asked) return "On Home every idea is a question to them. Add ask with the question (at most 8 words).";
  const shape = shapeProblem(asked);
  if (shape) return shape;
  const said = new Set(contentWords([...known.memory.filter((line) => line.kind === "life").map((line) => `${line.text} ${line.said}`), ...known.videos.map((video) => `${video.name} ${video.text}`), known.about].join(" ")));
  const strange = allWords(asked).filter((word) => contentWords(word).some((part) => !said.has(part) && !EVERYDAY.has(part) && !EVERYDAY.has(word)));
  if (strange.length) return `${strange.map((word) => `“${word}”`).join(", ")}: they never said that. Ask with their own words, or a plainer question.`;
  const taps = Array.isArray(answers) ? answers.filter((answer): answer is string => typeof answer === "string") : [];
  for (const tap of taps) {
    if (words(tap).length > 3 || /\d/.test(tap)) return `“${tap}” is too long or too exact for a tap. Taps are kinds of answer, three words at most (“A friend”, “Family”, “A customer”). With none that fit, leave answers out.`;
    const guess = allWords(tap).filter((word) => contentWords(word).some((part) => !KINDS.has(part) && !KINDS.has(word)));
    if (guess.length) return `“${tap}” guesses their answer. Taps are only kinds of answer (“A friend”, “Family”, “A customer”). With none that fit, leave answers out.`;
  }
  const like = existing.find((idea) => idea.ask && sameQuestion(idea.ask.question, asked));
  if (like) return like.state === "dismissed" ? `They said no to “${like.ask!.question}”, and this is close to it. Ask something different, or nothing.` : `“${like.ask!.question}” was already asked. Ask something different.`;
  return null;
}

/** However it is put, the answer is the thing people ask about. */
const PEOPLE_ASK = /\bpeople\b.*\bask/;
/** Two rows that ask the same thing. */
export function sameQuestion(a: string, b: string): boolean {
  if (fold(a) === fold(b) || (PEOPLE_ASK.test(fold(a)) && PEOPLE_ASK.test(fold(b)))) return true;
  const [x, y] = [contentWords(a), contentWords(b)];
  return Math.min(x.length, y.length) >= 2 && overlap(a, b) >= 0.75;
}
