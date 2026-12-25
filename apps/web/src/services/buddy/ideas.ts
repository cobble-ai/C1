/**
 * Ideas for you (prompt 26, part 3): at most 3 starting points on Home, each with where it came from. Every idea is
 * checked here before it is kept (`checkIdea`), whoever wrote it: its sources must exist, what it says about the person
 * must be in them, its numbers must be theirs, and none of a creator's words may be in it. Kept in this browser only.
 */
import { useSyncExternalStore } from "react";
import { compareWithUsual, knownReels, type BuddyReel } from "@openreel/agent-bridge/buddy-types";
import { allWords, contentWords, fold, isNonAnswer, numbersIn, overlap, sharedRun, stem } from "./words";

/** Where an idea came from, as facts; the words on the card are made from them (sources.ts), never by the agent. */
export type IdeaSource =
  | { kind: "memory"; id: string; text: string; at: number }
  | { kind: "video"; id: string; name: string }
  | { kind: "reel"; id: string; handle: string; url: string; postedAt: number | null; likes: number | null; times?: number; metric?: "views" | "likes"; count?: number; known: number; take?: string }
  | { kind: "questions"; id: string; handle: string; url: string; count: number; about: string }
  | { kind: "web"; id: string; host: string; about: string };

export interface IdeaAsk { question: string; answers: string[]; answered?: string; /** They skipped it: not asked again. */ skipped?: boolean }

export interface Idea {
  id: string;
  idea: string;
  why: string;
  sources: IdeaSource[];
  ask?: IdeaAsk;
  at: number;
  state: "open" | "later" | "planned" | "dismissed";
  /** Later: hidden until then. */
  until?: number;
  projectId?: string;
}

export const MAX_IDEAS = 3;
/** One idea is one short line (docs/design V12). One word over is let through: “DMs” and “TikTok's” count oddly. */
export const MAX_IDEA_WORDS = 12;
export const LATER_MS = 20 * 60 * 60 * 1000;
const KEEP = 60;
const KEY = "cobble-ideas";
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Idea[] } | null = null;

/** An idea built on “… Not right now” stood on nothing: it goes with the line (memory.ts). */
const emptySource = (source: IdeaSource): boolean => source.kind === "memory" && typeof source.text === "string" && source.text.includes("?") && isNonAnswer(source.text.replace(/^.*\?\s*/, ""));

function read(): Idea[] {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { return []; }
  if (cache && cache.raw === raw) return cache.value;
  let value: Idea[] = [];
  try {
    const stored = JSON.parse(raw ?? "[]") as unknown;
    // A card with no source is never shown, however it got here.
    if (Array.isArray(stored)) value = stored.filter((idea): idea is Idea => typeof idea?.idea === "string" && Array.isArray(idea.sources) && idea.sources.length > 0 && !idea.sources.some(emptySource));
  } catch { /* none */ }
  cache = { raw, value };
  return value;
}
function write(value: readonly Idea[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(value.slice(-KEEP))); } catch { /* nothing waits without storage */ }
  cache = null;
  for (const listener of [...listeners]) listener();
}
export const subscribeIdeas = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useIdeas = (): Idea[] => useSyncExternalStore(subscribeIdeas, read, read);
export const allIdeas = (): Idea[] => read();
export const ideaById = (id: string): Idea | undefined => read().find((idea) => idea.id === id);

/** The cards for Home: open ones (and later ones whose time came), newest first, at most 3. */
export function waitingIdeas(ideas: readonly Idea[] = read(), now = Date.now()): Idea[] {
  return ideas.filter((idea) => idea.state === "open" || (idea.state === "later" && (idea.until ?? 0) <= now)).sort((a, b) => b.at - a.at).slice(0, MAX_IDEAS);
}

const change = (id: string, patch: Partial<Idea>) => write(read().map((idea) => (idea.id === id ? { ...idea, ...patch } : idea)));
export const laterIdea = (id: string, now = Date.now()): void => change(id, { state: "later", until: now + LATER_MS });
export const dismissIdea = (id: string): void => change(id, { state: "dismissed" });
export const plannedIdea = (id: string, projectId: string): void => change(id, { state: "planned", projectId });
export function answerIdea(id: string, answer: string): void {
  const idea = ideaById(id);
  if (idea?.ask) change(id, { ask: { ...idea.ask, answered: answer.trim().slice(0, 200) } });
}
export function skipIdeaAsk(id: string): void {
  const idea = ideaById(id);
  if (idea?.ask) change(id, { ask: { ...idea.ask, skipped: true } });
}
/** A line was deleted: an idea that stood on it goes too. */
export function dropIdeasFrom(kind: IdeaSource["kind"], id: string): void {
  write(read().filter((idea) => idea.state === "planned" || !idea.sources.some((source) => source.kind === kind && source.id === id)));
}
/** A removed creator takes the ideas that came from them along. */
export function dropIdeasOfCreator(handle: string): void {
  write(read().filter((idea) => idea.state === "planned" || !idea.sources.some((source) => (source.kind === "reel" || source.kind === "questions") && source.handle === handle)));
}
export const forgetIdeas = (): void => write([]);

/** What an idea is checked against. */
export interface Known {
  memory: ReadonlyArray<{ id: string; kind: "life" | "preference"; text: string; said: string; at: number }>;
  videos: ReadonlyArray<{ id: string; name: string; text: string }>;
  reels: readonly BuddyReel[];
  /** What is said in a studied reel, by code. */
  transcripts: Readonly<Record<string, string>>;
  /** What Cobble measured in a studied reel, by code. */
  measured?: Readonly<Record<string, { cutsPerMinute: number; wordsPerMinute: number | null }>>;
  /** Pages this run's search really returned. */
  web: readonly string[];
  /** The rest that is known about them: the profile, in words. */
  about: string;
}

interface RawIdea { idea?: unknown; why?: unknown; sources?: unknown; ask?: unknown }
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** What "your …" may name without a source: the video itself and everyday things, never a fact about them. */
const YOUR_ANY = new Set(("video videos reel reels clip clips idea ideas story stories own next last first latest new audience viewers followers people phone camera face voice screen hand hands desk hook hooks style format script words " +
  "week day days month morning evening year weekend turn version take answer answers opinion side favourite favorite biggest best worst usual real whole actual current own work process experience name life build message messages inbox other reply replies").split(" ").map(stem));
const PAST = "was were had did got made left quit lost won built launched shipped started stopped found met told said went came took gave saw sold bought broke spent thought felt knew became began wrote ran fell kept".split(" ");
/** A number before one of these is how the video is built, not a claim. */
export const SHAPE = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[- ](things?|ways?|reasons?|steps?|seconds?|sec|clips?|shots?|lines?|cuts?|parts?|mistakes?|lessons?|questions?|words?|items?|versions?|minutes?|sentences?|examples?)\b/gi;

const TELLS_HOW = /\b(how (?:you|i|we|it)\b|why (?:you|i|we)\b|step[- ]by[- ]step|steps?\b|what (?:you|i|we) (?:learned|did|skipped)|walk(?:ing)?[- ]?through|behind the scenes)/;
/** Saying something does well needs numbers that say so. */
export const DOES_WELL = /\b((?:is|are|that's|keeps?) (?:really |already )?working(?! (?:on|at|from|with|in)\b)|works (?:well|right now)|do(?:es|ing)? (?:really |so |very )?(?:well|great)|did (?:really |so |very )?(?:well|great)|popular|viral|trending|proven|taking off|blowing up|blew up|a hit|perform(?:s|ed|ing)? (?:well|better)|better than (?:usual|their|his|her))\b/;

export function claimsAbout(words: string): string[] {
  const plain = fold(words);
  const out: string[] = [];
  for (const match of plain.matchAll(/\b(?:you|you've|you'd|i|i've|we|we've)\s+(?:(?:just|have|had|also|really|finally|already|never|once|then|only)\s+)*([\p{L}']+)/gu)) {
    const verb = match[1];
    if (PAST.includes(verb) || (/[^e]ed$/.test(verb) && verb.length > 4) || /(?:i|you|we)'ve/.test(match[0])) out.push(verb);
  }
  return out;
}
export const PAST_OF: Record<string, string> = { quit: "quit", left: "leave", lost: "lose", won: "win", built: "build", made: "make", got: "get", met: "meet", told: "tell", said: "say", went: "go", came: "come", took: "take", gave: "give", saw: "see", sold: "sell", bought: "buy", broke: "break", spent: "spend", thought: "think", felt: "feel", knew: "know", became: "become", began: "begin", wrote: "write", ran: "run", fell: "fall", kept: "keep", found: "find", did: "do", had: "have", was: "be", were: "be" };

/** What a past video held, left out or ended on: Cobble knows its title, format and hook, never what was in it (prompt 29). */
const IN_THE_OLD_ONE = /\b(?:video|videos|reel|reels|one)\s+(?:(?:only|just|barely|never|already)\s+)*(?:touched|covered|covers|ended|ends|stopped|stops|left|skipped|missed|showed|shows|mentioned|didn't|did not|doesn't)\b|\b(?:part|parts|bit|thing|things|side)\b[^.]{0,40}\b(?:it|that one|the last one|that video)\s+(?:didn't|did not|doesn't|never|left out|skipped|missed)\b|\bpicks? up where\b/;
const GENDERED: ReadonlyArray<[RegExp, RegExp]> = [
  [/\b(?:she|her|hers|herself)\b/, /\b(?:she|her|hers|herself|woman|girl|mother|mum|mom|sister|daughter|wife|girlfriend|aunt|gran|grandma|grandmother|niece)\b/],
  [/\b(?:he|him|his|himself)\b/, /\b(?:he|him|his|himself|man|guy|boy|father|dad|brother|son|husband|boyfriend|uncle|grandad|granddad|grandpa|grandfather|nephew)\b/],
];
const WHEN_THEY_DO = /\b(?:(?:after|before|between|during) (?:work|hours|shifts?|class|school|dinner|breakfast|lunch)|(?:at|every|each|all|late) (?:night|day|morning|evening|week|weekend)|(?:on|over) (?:the )?weekends?|in the (?:mornings?|evenings?|afternoons?))\b/g;
const WHAT_IT_DID = /\b(?:what|how)\b[^.?]{2,70}\b(?:did for|changed for|meant (?:to|for)|helped|saved)\b/;

/** A reel's structure in the agent's words, against what was measured: “silent” where somebody talks, “uncut” where it cuts. */
export function notInReel(take: string, transcript: string | undefined, measured: { cutsPerMinute: number; wordsPerMinute: number | null } | undefined): string | null {
  const said = fold(take);
  const quiet = /\b(?:silent|silence|wordless|(?:no|without|zero) (?:words?|talking|speech|speaking|voice|voiceover|narration))\b/.exec(said);
  if (quiet && ((measured?.wordsPerMinute ?? 0) > 0 || allWords(transcript ?? "").length > 2)) return `“${quiet[0]}” is not true of that reel: somebody talks in it. Say what it really does.`;
  const one = /\b(?:uncut|unbroken|(?:one|single|a single) (?:[\p{L}]+ ){0,2}(?:shot|scene)|no cuts|without (?:a )?cuts?|continuous)\b/u.exec(said);
  if (one && (measured?.cutsPerMinute ?? 0) > 0) return `“${one[0]}” is not true of that reel: it cuts ${Math.round(measured!.cutsPerMinute)} times a minute. Say what it really does.`;
  return null;
}

/** Verbs a question may use without taking anything for granted. */
const ASKABLE = new Set("do think want like use say show start see feel mean remember notice work have need call tell get keep love miss learn plan know go call find look hear hope wish prefer enjoy choose pick spend decide record film post talk share".split(" ").map(stem));
/** “Where do you make your candles?” takes it for granted that they make them, unless an answer can say no. */
export function takesForGranted(question: string, answers: readonly string[], life: string): string | null {
  const asked = /\b(?:where|when|how|why|what|which|who)\b[^?]*?\b(?:do|did) you (?:(?:two|both|usually|first|still|really) )*([\p{L}]+)/u.exec(fold(question));
  if (!asked || ASKABLE.has(stem(asked[1])) || answers.some((answer) => /\b(?:no|not|none|never|don't|didn't|neither|nothing|nowhere)\b/.test(fold(answer)))) return null;
  const words = new Set(allWords(fold(life)).map(stem));
  return words.has(stem(asked[1])) ? null : `The question takes it for granted that they ${asked[1]}, and they never said so. Ask whether, or give an answer that says no (“I don't ${asked[1]} them”).`;
}

/** What nobody told Cobble about people, times, results and old videos: found by an independent read of real ideas. */
export function unsaid(shown: string, question: string, answers: readonly string[], life: string): string | null {
  const said = fold(life);
  const old = IN_THE_OLD_ONE.exec(fold(shown));
  if (old && !said.includes(old[0])) return `“${old[0]}” says what was in a past video, and you know only its title, format and hook. Say what this one shows instead.`;
  const everything = fold([shown, question, ...answers].join(" . "));
  for (const [word, allowed] of GENDERED) {
    const found = word.exec(everything);
    if (found && !allowed.test(said)) return `“${found[0]}”: nobody told Cobble that about this person. Use their name, what they are, or “they”.`;
  }
  for (const match of fold(shown).matchAll(WHEN_THEY_DO)) if (!said.includes(match[0])) return `“${match[0]}” is not in the cited sources. Leave the time out, or ask it in ask.`;
  const did = WHAT_IT_DID.exec(fold(shown));
  if (did && !said.includes(did[0])) return `“${did[0]}” says it had a result, and nobody said it did. Offer what they did say, and ask how it went.`;
  return null;
}

/** One idea against what is known. The error is for the agent: what is wrong and what to do. */
export function checkIdea(raw: RawIdea, known: Known, existing: readonly Idea[] = [], now = Date.now()): { idea: Idea } | { error: string } {
  const idea = text(raw.idea, 140);
  const why = text(raw.why, 120);
  if (idea.length < 8) return { error: "Pass the idea in one line." };
  if (allWords(idea).length > MAX_IDEA_WORDS + 1) return { error: `The idea is too long. Say it in at most ${MAX_IDEA_WORDS} words.` };
  if (!why) return { error: "Pass why it might suit them, in one line." };
  const listed = Array.isArray(raw.sources) ? raw.sources.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null).slice(0, 4) : [];
  if (!listed.length) return { error: "No source, no idea: name where it came from by id, or leave it out." };
  const sources: IdeaSource[] = [];
  /** What the cited sources say, for the numbers and the claims. A `take` is the agent's own words, so it never counts. */
  const says: string[] = [];
  const life: string[] = [];
  for (const item of listed) {
    // memory_read shows a past video as video:<id>.
    const id = item.kind === "video" ? text(item.id, 300).replace(/^video:/, "") : text(item.id, 300);
    const take = text(item.take, 80);
    if (item.kind === "memory") {
      const line = known.memory.find((entry) => entry.id === id);
      if (!line) return { error: `There is no memory line ${id || "with that id"}. Use an id from memory_read.` };
      sources.push({ kind: "memory", id, text: line.text, at: line.at });
      says.push(line.text, line.said);
      if (line.kind === "life") life.push(line.text, line.said);
    } else if (item.kind === "video") {
      const video = known.videos.find((entry) => entry.id === id) ?? known.videos.find((entry) => fold(entry.name) === fold(id));
      if (!video) return { error: `There is no past video “${id}”. Use one from memory_read.` };
      sources.push({ kind: "video", id: video.id, name: video.name });
      says.push(video.text, video.name);
      life.push(video.text, video.name);
    } else if (item.kind === "reel" || item.kind === "questions") {
      const reel = known.reels.find((entry) => entry.code === id);
      if (!reel) return { error: `No reel ${id || "with that code"} was found by Cobble's check. Use a code you were given.` };
      if (item.kind === "reel") {
        const better = compareWithUsual(reel, known.reels);
        if (!take) return { error: "For a reel, say in take the structure to use, in a few words." };
        sources.push({ kind: "reel", id, handle: reel.handle, url: reel.url, postedAt: reel.postedAt, likes: reel.likes, known: knownReels(reel, known.reels), take, ...(better ? { times: Math.round(better.times * 10) / 10, metric: better.metric, count: better.count } : {}) });
        const wrong = notInReel(take, known.transcripts[id], known.measured?.[id]);
        if (wrong) return { error: wrong };
        if (numbersIn(take.replace(SHAPE, " ")).length) return { error: "take is the structure, in a few plain words, with no numbers besides how it is built (“a list, one item every 3 seconds”)." };
        says.push(...(better ? [`${Math.round(better.times)} ${better.times.toFixed(1)}`] : []), String(reel.likes ?? ""), String(reel.comments ?? ""));
      } else {
        const ids = Array.isArray(item.questionIds) ? [...new Set(item.questionIds.filter((q): q is string => typeof q === "string"))] : [];
        const real = ids.filter((q) => reel.questions.some((question) => question.id === q));
        if (!real.length) return { error: `None of those are questions viewers asked on ${id}. Pass their questionIds.` };
        if (!take) return { error: "For viewers' questions, say in take what they asked about, in your words." };
        sources.push({ kind: "questions", id, handle: reel.handle, url: reel.url, count: real.length, about: take });
        if (numbersIn(take.replace(SHAPE, " ")).length) return { error: "Leave numbers out of take." };
        says.push(String(real.length));
      }
    } else if (item.kind === "web") {
      const page = known.web.find((url) => url === id) ?? known.web.find((url) => url.replace(/[/#?].*$/, "") === id);
      if (!page) return { error: "That page did not come from your search. Use an address the search returned." };
      let host = "";
      try { host = new URL(page).hostname.replace(/^www\./, ""); } catch { return { error: "That is not a web address." }; }
      if (!take) return { error: "For a page, say in take what it says, in a few words." };
      if (numbersIn(take.replace(SHAPE, " ")).length) return { error: "Leave numbers out of what a page says: Cobble can't check them." };
      sources.push({ kind: "web", id: page, host, about: take });
    } else {
      return { error: "A source is memory, video, reel, questions or web." };
    }
  }

  let ask: IdeaAsk | undefined;
  if (raw.ask && typeof raw.ask === "object") {
    const { question, answers } = raw.ask as { question?: unknown; answers?: unknown };
    const q = text(question, 120);
    const options = (Array.isArray(answers) ? answers : []).map((answer) => text(answer, 40)).filter(Boolean).slice(0, 3);
    if (!q || options.length < 2) return { error: "ask needs one short question and 2 or 3 short answers to tap." };
    if (allWords(q).length > 14) return { error: "The question is too long. Keep it to 12 words." };
    ask = { question: q, answers: options };
  }
  if (!life.length && !ask) return { error: "Nothing in it comes from their own life. Add ask with one tiny question about them, or a memory line or past video as a source." };

  const shown = `${idea}. ${why}`;
  // Nothing about the person that the sources don't say.
  const theirs = new Set(contentWords([...says, ...life, known.about, ...known.memory.map((line) => `${line.text} ${line.said}`), ...known.videos.map((video) => `${video.name} ${video.text}`)].join(" ")));
  const lifeWords = new Set(contentWords(life.join(" ")).concat(allWords(life.join(" "))));
  // True of every reel here: they saved its creator.
  if (sources.some((source) => source.kind === "reel" || source.kind === "questions")) lifeWords.add("saved");
  for (const verb of claimsAbout(shown)) {
    if (!lifeWords.has(verb) && !lifeWords.has(stem(verb)) && !lifeWords.has(stem(PAST_OF[verb] ?? verb))) return { error: `“you ${verb}” is not in a source from their life. Say only what they said, or ask it in ask.` };
  }
  // "Carl keeps coming up": what happens again and again is a fact too.
  for (const match of fold(shown).matchAll(/\b(?:keeps?|always|never stops?) ([\p{L}]+ing)\b/gu)) {
    if (!lifeWords.has(match[1]) && !lifeWords.has(stem(match[1]))) return { error: `“${match[0]}” is not something they said. Use what they said, in their words, or leave it out.` };
  }
  for (const match of fold(`${shown} ${ask?.question ?? ""}`).matchAll(/\byour\s+([\p{L}]+)(?:\s+([\p{L}]+))?/gu)) {
    const [first, second] = [stem(match[1]), stem(match[2] ?? "")];
    if (!theirs.has(first) && !YOUR_ANY.has(first) && !(second && theirs.has(second))) return { error: `“your ${match[1]}” is not something they told Cobble. Leave it out, or ask.` };
  }
  const guessed = unsaid(shown, ask?.question ?? "", ask?.answers ?? [], life.join(" . "));
  if (guessed) return { error: guessed };
  const granted = ask && takesForGranted(ask.question, ask.answers, life.join(" . "));
  if (granted) return { error: granted };
  // "Your last video" is the newest one, not whichever is cited (known.videos is newest first).
  const cited = sources.find((source) => source.kind === "video");
  if (/\b(?:last|latest|newest) (?:[\p{L}]+ )?(?:video|reel|one|build)\b/u.test(fold(shown)) && cited && cited.id !== known.videos[0]?.id) return { error: `“${known.videos[0]?.name}” is their last video, not “${"name" in cited ? cited.name : ""}”. Name the video, or leave “last” out.` };
  // The card names the past video by itself. Anything else said about it is a guess: only its title is known.
  const about = /\b(?:your|that|the)\s+(?:[\p{L}\p{N}'’“”"-]+\s+){0,7}?(?:videos?|reels?)\b/u.exec(fold(why));
  if (about && sources.some((source) => source.kind === "video") && !sources.some((source) => source.kind === "questions")) return { error: `“${about[0]}”: the card already shows which past video it comes from, and you know only its title. In why, say what this new video shows, and don't describe or compare the old one.` };
  const allowed = new Set(says.flatMap((part) => numbersIn(part, true)));
  const bad = numbersIn(shown.replace(SHAPE, " ")).filter((n) => !allowed.has(n));
  if (bad.length) return { error: `The number ${bad[0]} is not in its sources. Leave it out.` };
  const backed = sources.some((source) => source.kind === "web" || (source.kind === "reel" && (source.times ?? 0) >= 1.2));
  const well = DOES_WELL.exec(fold(`${shown} ${sources.map((source) => ("take" in source ? source.take ?? "" : "")).join(" ")}`));
  if (well && !backed && !fold(life.join(" ")).includes(well[0])) return { error: `“${well[0]}” says it does well, and no source's numbers say that (too few to compare, or about their usual). Say what the structure would do for this idea instead.` };
  // A how, a why or a list of steps needs something only they know, and one line about them never holds it.
  if (TELLS_HOW.test(fold(idea)) && !ask) return { error: "This promises a how, a why or steps, and what they said doesn't hold those. Add ask with one tiny question for the missing part (“What was the hardest step?” with 2 or 3 short answers)." };
  // Structure from creators, never their words.
  const own = life.join(" . ");
  for (const reel of known.reels) {
    const words = [reel.caption, known.transcripts[reel.code] ?? "", ...reel.questions.map((question) => question.text)].join(" . ");
    for (const part of [idea, why, ask?.question ?? "", ...sources.flatMap((source) => (source.kind === "reel" ? [source.take ?? ""] : source.kind === "questions" ? [source.about] : []))]) {
      const run = sharedRun(part, words, 5);
      if (run && !sharedRun(run, own, 5)) return { error: `“${run}” is @${reel.handle}'s wording. Take the structure and say it in plain words of your own.` };
    }
  }
  const like = existing.find((other) => overlap(other.idea, idea) >= 0.6);
  if (like?.state === "dismissed") return { error: `They said “${like.idea}” isn't for them, and this is close to it. Offer something different, or nothing.` };
  if (like) return { error: `“${like.idea}” is nearly the same idea and was already offered. Leave this one out.` };
  return { idea: { id: `idea-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, idea, why, sources, ...(ask ? { ask } : {}), at: now, state: "open" } };
}

/** Check and keep up to 3 ideas; the newest 3 show, older open ones make room. */
export function addIdeas(raw: readonly unknown[], known: Known, now = Date.now()): { added: Idea[]; refused: Array<{ idea: string; error: string }> } {
  const added: Idea[] = [];
  const refused: Array<{ idea: string; error: string }> = [];
  for (const [index, item] of raw.slice(0, MAX_IDEAS).entries()) {
    const entry = (typeof item === "object" && item ? item : {}) as RawIdea;
    // The first one listed is the newest, so it stands first.
    const checked = checkIdea(entry, known, [...read(), ...added], now - index);
    if ("error" in checked) refused.push({ idea: text(entry.idea, 60), error: checked.error });
    else added.push(checked.idea);
  }
  if (added.length) {
    const kept = new Set([...read(), ...added].filter((idea) => idea.state === "open").sort((a, b) => b.at - a.at).slice(0, MAX_IDEAS).map((idea) => idea.id));
    write([...read(), ...added].filter((idea) => idea.state !== "open" || kept.has(idea.id)));
  }
  return { added, refused };
}
