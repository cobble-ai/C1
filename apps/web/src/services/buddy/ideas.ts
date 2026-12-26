/**
 * Ideas for you (prompt 26, part 3): at most 3 starting points on Home, each with where it came from. Every idea is
 * checked here before it is kept (`checkIdea`), whoever wrote it: its sources must exist, what it says about the person
 * must be in them, its numbers must be theirs, and none of a creator's words may be in it. Kept in this browser only.
 */
import { useSyncExternalStore } from "react";
import { REEL_SHAPES, compareWithUsual, knownReels, type BuddyReel } from "@openreel/agent-bridge/buddy-types";
import { rowProblem } from "./row-check";
import { allWords, contentWords, fold, isNonAnswer, numbersIn, overlap, sharedRun, stem } from "./words";

/** Where an idea came from, as facts; the words on the card are made from them (sources.ts), never by the agent. */
export type IdeaSource =
  | { kind: "memory"; id: string; text: string; at: number }
  | { kind: "video"; id: string; name: string }
  | { kind: "reel"; id: string; handle: string; url: string; postedAt: number | null; likes: number | null; times?: number; metric?: "views" | "likes"; count?: number; known: number; /** Measured on this computer when it was read: what the card says about the reel itself. */ seconds?: number }
  | { kind: "questions"; id: string; handle: string; url: string; count: number; about: string }
  | { kind: "web"; id: string; host: string; about: string };

export interface IdeaAsk { question: string; /** Kinds of answer to tap, or none. */ answers: string[]; answered?: string; /** They skipped it: not asked again. */ skipped?: boolean }

export interface Idea {
  id: string;
  idea: string;
  /** What the video would be called, 5 words at most (prompt 30). */
  name?: string;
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
export function waitingIdeas(ideas: readonly Idea[] = read(), now = Date.now(), count = MAX_IDEAS): Idea[] {
  return ideas.filter((idea) => idea.state === "open" || (idea.state === "later" && (idea.until ?? 0) <= now)).sort((a, b) => b.at - a.at).slice(0, count);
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
  /** How long a studied reel is, by code. */
  measured?: Readonly<Record<string, { seconds: number }>>;
  /** Pages this run's search really returned. */
  web: readonly string[];
  /** The rest that is known about them: the profile, in words. */
  about: string;
}

interface RawIdea { idea?: unknown; name?: unknown; sources?: unknown; ask?: unknown }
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

/** How a video is filmed and told. An idea is these words around what the person said; any other word is a fact somebody has to have told Cobble. */
const FILM_WORDS = new Set(("film shoot shot scene camera phone clip footage picture photo frame close wide hold show read answer reply follow tell told talk walk ask say speak spoken voice narrate narration narrator hear listen watch look see open draw count point write try use " +
  "make go start finish end begin first last next one two three four five six seven eight nine ten step order turn time lapse minute second hour day morning evening week month today now story list question card label caption title word line sentence part bit piece " +
  "small big short long quiet quick slow calm plain honest whole single same each every all both together alone side face hand eye loud aloud straight still thing way reason moment idea video reel people person someone viewer saved creator live tour guess test compare split " +
  "half between beside inside front bad good only item take keep give get let put bring move stand sit hidden aside update left silent silence music sound them they their other others").split(" ").flatMap((word) => [word, stem(word), stem(`${word}s`), stem(`${word}ing`), stem(`${word}ed`)]));
const ON_SCREEN = /\bon[- ]?screen\b|\bscreen[- ]record\p{L}*/gu;
const SAYS_NO = /\b(?:no|not|none|never|don't|didn't|neither|nothing|nobody|nowhere)\b/;
const ASKS_WHETHER = /^(?:is|are|was|were|do|does|did|has|have|had|can|could|will|would)\b/;

/** The words of an idea that nobody told Cobble: “bench” and “buyer” in “one pedal from bench to buyer” (prompt 29). */
export function wordsNobodySaid(idea: string, said: Iterable<string>, ask?: { question: string; answers: readonly string[] }): string[] {
  const known = new Set(said);
  // A thing the question asks about, and that an answer can turn down, isn't taken for granted.
  if (ask && ASKS_WHETHER.test(fold(ask.question)) && ask.answers.some((answer) => SAYS_NO.test(fold(answer)))) for (const word of contentWords(ask.question)) known.add(word);
  return [...new Set(allWords(fold(idea).replace(ON_SCREEN, " ")).filter((word) => contentWords(word).some((part) => !known.has(part) && !FILM_WORDS.has(part) && !FILM_WORDS.has(word) && !/^\d+$/.test(part))))];
}

/** Verbs a question may use without taking anything for granted. */
const ASKABLE = new Set("do think want like use say show start see feel mean remember notice work have need call tell get keep love miss learn plan know go call find look hear hope wish prefer enjoy choose pick spend decide record film post talk share".split(" ").map(stem));
/** Things that happen to everybody. */
const ANY_WEEK = /^what(?:'s| is| has|'ve| have)?(?: you)? (?:broke|happened|changed|surprised|annoyed|went (?:wrong|well|right|better)|made you|took|stuck|new|different|next)\b/;
/** Somebody who says things: “Carl keeps DMing me”. */
export const SAYS_THINGS = /\b(says?|said|tells?|told|writes?|wrote|writing|email\w*|messag\w*|dms?|dming|texts?|texted|asks?|asked|asking|calls?|called me|rings?|comments?|replie[sd])\b/i;
const WH = /\b(?:where|when|how|why|what|which|who)\b/;
/**
 * “Where do you make your candles?” takes it for granted that they make them, and “What does Alex bring you?” that Alex
 * brings something. Fine when an answer can say no, or when it asks what they think, want or said.
 */
export function takesForGranted(question: string, answers: readonly string[], life: string): string | null {
  const asked = fold(question);
  // “Did you finish the studio's map?” says they took the job on, when all they said is that a studio asked.
  const begun = /\b(?:finish(?:ed|ing)?|complet(?:e|ed|ing)|stop(?:ped|ping)?|still|again|anymore|go(?:ne)? back|went back)\b/.exec(asked);
  if (begun && !fold(life).includes(begun[0]) && !answers.some((answer) => /\b(?:didn t|did not|haven t|have not|never|don t|do not|not started)\b/.test(fold(answer).replace(/['’]/g, " ")))) return `“${begun[0]}” takes it for granted that they began, and they never said so. Ask whether it happened at all (“Did you make the map?”), or give an answer like “I never started”.`;
  // “Have you started the hotel's tiles?” with “Not yet”: a hotel asked, and nobody said they took it on.
  const started = /\b(?:start(?:ed|ing)?|beg[au]n|beginning)\b/.exec(asked);
  if (started && !/\b(?:start|beg[aiu]n)/.test(fold(life)) && !answers.some((answer) => /\b(?:not doing|won t|will not|never|said no|turned|not going to)\b/.test(fold(answer).replace(/['’]/g, " ")))) return `“${started[0]}” takes it for granted that they said yes to it, and they never said so. Ask whether it's happening (“Are you printing the tiles?”, with “No”), or give an answer like “I'm not doing it”.`;
  if (answers.some((answer) => SAYS_NO.test(fold(answer)))) return null;
  // “Do you sew the bags by hand?” with “By hand”, “On a machine”: they make bags, and nobody said they sew them.
  const does = /^(?:do|did) you (?:(?:two|both|usually|first|still|really|ever|always) )*([\p{L}]+)/u.exec(asked)?.[1];
  if (does && !ASKABLE.has(stem(does)) && !new Set(allWords(fold(life)).map(stem)).has(stem(does))) return `“${does}” takes it for granted that they do that, and they never said so. Ask with an answer that says no (“I don't ${does} them”), or use their own word.`;
  if (!WH.test(asked)) return null;
  // “Who could you build something tiny for?” takes nothing for granted, and “What broke this week?” only that a week went by.
  if (/\b(?:who|what|where|when|how|which|why)\b(?: \S+){0,2}? (?:could|would|should|might)\b/.test(asked) || ANY_WEEK.test(asked)) return null;
  // “What did Carl say this time?” only when they said Carl keeps writing. What somebody thinks or wants can always be asked.
  const third = /^(?:what|when|where|how) (?:did|does|do|would) ([\p{L}'’-]+(?: [\p{L}'’-]+)?) (say|think|want|ask|need|mean|write|call)\b/u.exec(asked);
  if (third && allWords(third[1]).every((word) => new Set(allWords(fold(life))).has(word) || ["the", "your"].includes(word))) {
    if (!/^(?:say|ask|write|call)$/.test(third[2])) return null;
    const who = allWords(third[1]).filter((word) => !["the", "your"].includes(word));
    if (life.split(" . ").some((line) => who.every((word) => allWords(line).includes(word)) && SAYS_THINGS.test(line))) return null;
    return `They never said ${third[1]} said anything. Ask whether (“Did ${third[1]} find anything?”), or what ${third[1]} thinks.`;
  }
  const verb = /\b(?:where|when|how|why|what|which|who)\b[^?]*?\b(?:do|did|would|will|can|could|should) you (?:(?:two|both|usually|first|still|really) )*([\p{L}]+)/u.exec(asked)?.[1];
  if (verb && (ASKABLE.has(stem(verb)) || new Set(allWords(fold(life)).map(stem)).has(stem(verb)))) return null;
  return "The question takes something for granted that they never said. Ask whether (“Did…?”, “Is there…?”), or give an answer that says no.";
}
/** “What changed in your desks” says something changed. The line says what is filmed; what happened is for them to say. */
const HOOK_WORD = /\b(?:what|why|how)\b(?! (?:is|are|'s) (?:in|on|inside|under)\b)/;
/** Nobody has counted the others. */
const LIKE_NOBODY = /\b(?:nobody else|no one else|no-one else|everyone|everybody|most people|the only|unlike (?:any|other)[\p{L}]*)\b/u;

/** Something they'd have to have: “your question”, “your plugin question”. */
const HAS_ONE = /\byour (?:[\p{L}'’-]+ ){0,3}?(question|answer|reply|reason|guess|test|list|problem|doubt|rule|trick|secret|mistake|goal)s?\b/u;

/** Moving something somewhere is a thing they did, not a way to film. */
const MOVED_IT = /\b(taking|bringing|moving|giving|getting|putting|sending|carrying)\b(?! (?:one|a|the|this|that)? ?(?:take|shot|photo|picture|look|question|turn|slow|close)\b)[^.]{1,60}\b(?:to|into|back|home|away|up|down)\b/;
const NEVER = /(?!)/;
const MOVED_AS: Record<string, RegExp> = { [stem("taking")]: /\btook\b/, [stem("bringing")]: /\bbrought\b/, [stem("giving")]: /\bgave\b/, [stem("getting")]: /\bgot\b/, [stem("sending")]: /\bsent\b/, [stem("carrying")]: /\bcarried\b/ };

/** What nobody told Cobble about people, times, results and old videos: found by an independent read of real ideas. */
export function unsaid(shown: string, question: string, answers: readonly string[], life: string): string | null {
  const said = fold(life);
  const old = IN_THE_OLD_ONE.exec(fold(shown));
  if (old && !said.includes(old[0])) return `“${old[0]}” says what was in a past video, and you know only its title, format and hook. Say what this one shows instead.`;
  // “You ask your plugin question to camera”: they make a plugin, and never said they had a question (prompt 29).
  const has = HAS_ONE.exec(fold(`${shown} . ${question}`));
  if (has && !new RegExp(`\\b${has[1]}`).test(said)) return `“${has[0]}” says they have a ${has[1]}, and they never said so. Say “a ${has[1]} about…” instead.`;
  // “Taking wool to the Bristol shop”: a shop sold out of it, and nobody said who took it there (prompt 29).
  const trip = MOVED_IT.exec(fold(shown));
  if (trip && !new Set(allWords(said).map(stem)).has(stem(trip[1])) && !(MOVED_AS[stem(trip[1])] ?? NEVER).test(said)) return `“${trip[0]}” says they did that, and they never said so. Say what is filmed (“The wool at the shop”), or ask it in ask.`;
  const everything = fold([shown, question, ...answers].join(" . "));
  for (const [word, allowed] of GENDERED) {
    const found = word.exec(everything);
    if (found && !allowed.test(said)) return `“${found[0]}”: nobody told Cobble that about this person. Use their name, what they are, or “they”.`;
  }
  for (const match of fold(shown).matchAll(WHEN_THEY_DO)) if (!said.includes(match[0])) return `“${match[0]}” is not in the cited sources. Leave the time out, or ask it in ask.`;
  const alone = LIKE_NOBODY.exec(fold(shown));
  if (alone && !said.includes(alone[0])) return `“${alone[0]}” is about other people, and nobody measured them. Leave it out.`;
  const did = WHAT_IT_DID.exec(fold(shown));
  if (did && !said.includes(did[0])) return `“${did[0]}” says it had a result, and nobody said it did. Offer what they did say, and ask how it went.`;
  return null;
}

/** One idea against what is known. The error is for the agent: what is wrong and what to do. */
export function checkIdea(raw: RawIdea, known: Known, existing: readonly Idea[] = [], now = Date.now()): { idea: Idea } | { error: string } {
  const idea = text(raw.idea, 140);
  if (idea.length < 8) return { error: "Pass the idea in one line." };
  if (allWords(idea).length > MAX_IDEA_WORDS + 1) return { error: `The idea is too long. Say it in at most ${MAX_IDEA_WORDS} words.` };
  const listed = Array.isArray(raw.sources) ? raw.sources.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null).slice(0, 4) : [];
  if (!listed.length) return { error: "No source, no idea: name where it came from by id, or leave it out." };
  const sources: IdeaSource[] = [];
  /** What the cited sources say, for the numbers and the claims. A `take` is the agent's own words, so it never counts, and a reel's is never shown: even from a fixed list of shapes it picked a wrong one (prompt 29). */
  const says: string[] = [];
  const life: string[] = [];
  /** The shapes it borrows: words the idea may use for how it is filmed. */
  const borrowed: string[] = [];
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
        if (take && !(REEL_SHAPES as readonly string[]).includes(fold(take))) return { error: `take is the shape to borrow, one of: ${REEL_SHAPES.map((shape) => `“${shape}”`).join(", ")}. Pick the one you saw, or leave take out.` };
        borrowed.push(take);
        sources.push({ kind: "reel", id, handle: reel.handle, url: reel.url, postedAt: reel.postedAt, likes: reel.likes, known: knownReels(reel, known.reels), ...known.measured?.[id], ...(better ? { times: Math.round(better.times * 10) / 10, metric: better.metric, count: better.count } : {}) });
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
    if (!q || options.length === 1) return { error: "ask needs one short question, and 2 or 3 kinds of answer to tap or none." };
    if (allWords(q).length > 14) return { error: "The question is too long. Keep it to 12 words." };
    // “Did you make the farmer's map?” with “Not yet” says they will. A plain no is true either way (prompt 29).
    const denies = options.some((answer) => /\b(?:no|none|never|nothing|nobody|don't|didn't|isn't|not doing)\b/.test(fold(answer)));
    ask = { question: q, answers: denies ? options : options.map((answer) => (/^not yet$/i.test(answer) ? "No" : answer)) };
  }
  if (!life.length && !ask) return { error: "Nothing in it comes from their own life. Add ask with one tiny question about them, or a memory line or past video as a source." };

  const shown = idea;
  // Nothing about the person that the sources don't say.
  const theirs = new Set(contentWords([...says, ...life, known.about, ...known.memory.map((line) => `${line.text} ${line.said}`), ...known.videos.map((video) => `${video.name} ${video.text}`)].join(" ")));
  const lifeWords = new Set(contentWords(life.join(" ")).concat(allWords(life.join(" "))));
  const strange = wordsNobodySaid(idea, [...theirs, ...sources.flatMap((source) => contentWords("about" in source ? source.about : "")), ...contentWords(borrowed.join(" "))], ask);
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
  const own = life.join(" . ");
  const guessed = unsaid(shown, ask?.question ?? "", ask?.answers ?? [], life.join(" . "));
  if (guessed) return { error: guessed };
  const granted = ask && takesForGranted(ask.question, ask.answers, life.join(" . "));
  if (granted) return { error: granted };
  // "Your last video" is the newest one, not whichever is cited (known.videos is newest first).
  const cited = sources.find((source) => source.kind === "video");
  if (/\b(?:last|latest|newest) (?:[\p{L}]+ )?(?:video|reel|one|build)\b/u.test(fold(shown)) && cited && cited.id !== known.videos[0]?.id) return { error: `“${known.videos[0]?.name}” is their last video, not “${"name" in cited ? cited.name : ""}”. Name the video, or leave “last” out.` };
  const allowed = new Set(says.flatMap((part) => numbersIn(part, true)));
  const bad = numbersIn(shown.replace(SHAPE, " ")).filter((n) => !allowed.has(n));
  if (bad.length) return { error: `The number ${bad[0]} is not in its sources. Leave it out.` };
  const backed = sources.some((source) => source.kind === "web" || (source.kind === "reel" && (source.times ?? 0) >= 1.2));
  const well = DOES_WELL.exec(fold(shown));
  if (well && !backed && !fold(life.join(" ")).includes(well[0])) return { error: `“${well[0]}” says it does well, and no source's numbers say that (too few to compare, or about their usual). Say what the structure would do for this idea instead.` };
  const hook = HOOK_WORD.exec(fold(idea));
  if (hook && !fold(own).includes(fold(idea).slice(hook.index, hook.index + 24))) return { error: `“${hook[0]}” promises an answer they never gave (“What changed in your desks” says something changed). Say what is filmed: who or what, where, in which shape.` };
  // A how, a why or a list of steps needs something only they know, and one line about them never holds it.
  if (TELLS_HOW.test(fold(idea)) && !ask) return { error: "This promises a how, a why or steps, and what they said doesn't hold those. Add ask with one tiny question for the missing part (“What was the hardest step?” with 2 or 3 short answers)." };
  // Structure from creators, never their words.
  for (const reel of known.reels) {
    const words = [reel.caption, known.transcripts[reel.code] ?? "", ...reel.questions.map((question) => question.text)].join(" . ");
    for (const part of [idea, ask?.question ?? "", ...sources.flatMap((source) => (source.kind === "questions" ? [source.about] : []))]) {
      const run = sharedRun(part, words, 5);
      if (run && !sharedRun(run, own, 5)) return { error: `“${run}” is @${reel.handle}'s wording. Take the structure and say it in plain words of your own.` };
    }
  }
  const like = existing.find((other) => overlap(other.idea, idea) >= 0.6);
  if (like?.state === "dismissed") return { error: `They said “${like.idea}” isn't for them, and this is close to it. Offer something different, or nothing.` };
  if (like) return { error: `“${like.idea}” is nearly the same idea and was already offered. Leave this one out.` };
  // Last: the messages above say more about what is wrong.
  if (strange.length) return { error: `${strange.map((word) => `“${word}”`).join(", ")}: they never said that. Use their own words and how it is filmed, or ask whether it is so in ask (“Is there a …?”, with an answer that says no).` };
  const name = text(raw.name, 60).replace(/[.!…]+$/, "");
  // A name that says something they didn't is no name: the video is called by the idea's own words then.
  const named = name && name.split(" ").length <= 5 && !wordsNobodySaid(name, [...theirs, ...contentWords(idea)], ask).length && !claimsAbout(name).some((verb) => !lifeWords.has(verb));
  return { idea: { id: `idea-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, idea, ...(named ? { name } : {}), sources, ...(ask ? { ask } : {}), at: now, state: "open" } };
}

/** Check and keep up to 3 ideas; the newest 3 show, older open ones make room. `rows`: for Home, where each one is a question to the person (rows.ts). */
export function addIdeas(raw: readonly unknown[], known: Known, now = Date.now(), rows = false): { added: Idea[]; refused: Array<{ idea: string; error: string }> } {
  const added: Idea[] = [];
  const refused: Array<{ idea: string; error: string }> = [];
  for (const [index, item] of raw.slice(0, MAX_IDEAS).entries()) {
    const entry = (typeof item === "object" && item ? item : {}) as RawIdea;
    // The first one listed is the newest, so it stands first.
    const asked = rows ? rowProblem(entry.ask, known, [...read(), ...added]) : null;
    const checked = asked ? { error: asked } : checkIdea(entry, known, [...read(), ...added], now - index);
    if ("error" in checked) refused.push({ idea: text(entry.idea, 60), error: checked.error });
    else added.push(checked.idea);
  }
  if (added.length) {
    const kept = new Set([...read(), ...added].filter((idea) => idea.state === "open").sort((a, b) => b.at - a.at).slice(0, MAX_IDEAS).map((idea) => idea.id));
    write([...read(), ...added].filter((idea) => idea.state !== "open" || kept.has(idea.id)));
  }
  return { added, refused };
}
