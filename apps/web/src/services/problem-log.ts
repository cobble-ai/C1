/**
 * What "Something wrong?" can put in its report: the last few things done and the last few errors, kept in this tab
 * (memory, and sessionStorage so a crash and reload keeps them). Nothing here is ever sent anywhere.
 *
 * It is an allow-list. An action or a known error is one of the names below, so no words of the person's can come with
 * it. An error nobody foresaw is cut down before it is written: see scrubError.
 */

/** Things done, in English; the report shows them translated. */
export const ACTIONS = {
  "open-home": "Opened Home",
  "open-plan": "Opened Plan",
  "open-film": "Opened Film",
  "open-new-video": "Opened New video",
  "open-check-plan": "Opened Check the plan",
  "open-cut": "Opened the cut",
  "open-editor": "Opened the editor",
  "open-done": "Opened the end screen",
  "open-setup": "Opened Setup",
  "open-other": "Opened another screen",
  "clips-added": "Added clips: {count}",
  "clips-removed": "Removed clips: {count}",
  "asked-cobble": "Asked Cobble for something",
  "cobble-done": "Cobble finished",
  "cobble-stopped": "Stopped Cobble",
  "edit-clips": "Changed clips on the timeline",
  "edit-text": "Changed text or captions",
  "edit-sound": "Changed the sound",
  "edit-look": "Changed the look",
  "edit-tracks": "Changed tracks",
  "edit-plan": "Changed the plan",
  "edit-other": "Changed the video",
  "export-start": "Started an export",
  "export-done": "Finished an export",
  "connected": "Claude connected",
  "reloaded": "Opened Cobble in this tab",
} as const;
export type ActionKey = keyof typeof ACTIONS;

/** Errors we know, each one fixed line. */
export const ERRORS = {
  "claude-limit": "Claude plan's limit reached",
  "claude-credit": "Claude account out of credit",
  "claude-busy": "Claude was busy",
  "claude-signed-out": "Claude Code signed out",
  "claude-offline": "Claude could not be reached",
  "claude-model": "Model not on this Claude plan",
  "claude-too-long": "Chat too long for Claude",
  "claude-connection-lost": "Connection to the bridge lost",
  "claude-reloaded": "Page reloaded during a request",
  "claude-missing": "Claude Code not found",
  "claude-other-request": "Another request was running",
  "claude-request-too-long": "Message too long",
  "claude-unknown": "Claude stopped with an unknown error",
  "bridge-outdated": "Bridge out of date",
  "bridge-other": "Found a bridge that belongs to another tab",
  "bridge-no-answer": "Pressed Connect: no bridge answered",
  "import-empty": "Clip not added: empty file",
  "import-gone": "Clip not added: file moved or drive gone",
  "import-disk-full": "Clip not added: disk full",
  "import-camera": "Clip not added: camera format",
  "import-not-media": "Clip not added: not a video, sound or picture",
  "import-broken": "Clip not added: could not be read",
  "disk-full": "Disk full: clips not saved in the browser",
  "not-kept": "A clip was not saved in the browser",
  "save-disk-full": "Edits not saved: disk full",
  "save-failed": "Edits not saved",
  "transcribe-failed": "A clip was not transcribed",
  "export-disk-full": "Export failed: disk full",
  "export-not-allowed": "Export failed: not allowed to save there",
  "export-gone": "Export failed: folder or clip gone",
  "export-memory": "Export failed: out of memory",
  "export-too-big": "Export failed: too big to save that way",
  "export-failed": "Export failed",
  "crash": "The screen crashed",
} as const;
export type ErrorKey = keyof typeof ERRORS;

export interface LoggedAction { at: number; did: ActionKey; count?: number }
export interface LoggedError { at: number; kind?: ErrorKey; /** An unknown error: its type, and what is left of its message. */ type?: string; text?: string }

const ACTION_LIMIT = 10;
const ERROR_LIMIT = 8;
const KEY = "cobble-problem-log";
/** The same thing again within this time is one line ("Changed clips on the timeline"). */
const SAME_MS = 60_000;

const has = <T extends object>(map: T, key: unknown): key is keyof T => typeof key === "string" && Object.prototype.hasOwnProperty.call(map, key);

/** Error types that say something and can't hold anyone's words. */
const TYPES = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "AggregateError", "AbortError", "NotFoundError", "NotReadableError", "NotAllowedError", "NotSupportedError", "SecurityError", "NetworkError", "QuotaExceededError", "InvalidStateError", "InvalidAccessError", "DataError", "DataCloneError", "EncodingError", "OperationError", "TimeoutError", "ConstraintError", "TransactionInactiveError", "UnknownError", "VersionError", "ChunkLoadError", "CompileError", "LinkError", "RuntimeError", "IndexSizeError"]);

/** Little words. A name that holds one ("The office") does not take it out of every error. */
const LITTLE = new Set((`
a an and are as at be because been but by can cannot can't could couldn't did didn't do does doesn't for from had has have if in
into is isn't it its more no not of off on only or out so than that the then there this to too was wasn't were when while will with without
`).trim().split(/\s+/));

/** The words an error message may keep, besides those. Every other word becomes "…": what isn't here can't get out. */
const VOCABULARY = new Set((`
abort aborted access active allocation allowed already api argument array assertion async attempt attribute audio available bad bitrate blob blocked
body boolean browser buffer bytes cache call called callback cancelled canvas chunk class client clip clips clone close closed codec color colour command
config configuration configured connect connection constraint constructor context convert corrupt corrupted count crashed create created current damaged
data database decode decoded decoder decoding default defined delete denied depth destroyed device different disconnected disk dispose disposed document done
download duplicate duration dynamically element empty encode encoded encoder encoding end entry error event exceeded exceeds exception exist exists expected export external
fail failed failure fetch fetched field file files find finite finished font format found frame frames full function generic get given gpu handle header height http id image imported import
index infinite initialize initialized input insufficient instance integer internal invalid iterable key large length limit limitations line load loaded loading locked long lost
manifest maximum media memory message method minimum missing mode model module mounted moved must name named native network never new node none null number object
offline offset open opened operation option options orphaned output overflow parameter parse parsed parsing part password path pending permission permitted pipeline pixel play playback
position preload process project promise properties property protocol provided quota range rate read readable reading ready received recursion reduce
reference refused region register rejected released render rendered rendering renderer request requested required reset resize resolve resource response result retry
running sample sandbox save saved schema script security seek segment select sequence server session set shader shared signal size skipped small sound source space stack start started state
status step stop stopped storage store stored stream string stylesheet subtitle support supported switch synchronous syntax system tainted target text texture thread thrown time timed
timeline timeout timestamp token track tracks transaction transfer transform type types unable undefined unexpected unhandled uninitialized unknown unlink unload unmounted unreachable
unrecognizable unrecognized unsupported update updated upload url used user valid value values version video view visible wait waiting wasm webgl webgpu webcodecs websocket whisper width window worker write writable
writing written wrong zero
maximum call stack hydration hook hooks react component children
indexeddb videodecoder videoencoder audiodecoder audioencoder audiocontext offscreencanvas imagebitmap mediabunny getcontext createwritable
`).trim().split(/\s+/));

/** What must never come out, from the project open now: its names (any single word) and its texts (any three words in a row, or a whole text of two). */
export interface PrivateWords { names: readonly string[]; texts: readonly string[] }
let privateWords: (() => PrivateWords) | null = null;
export function setPrivateWords(read: (() => PrivateWords) | null): void {
  privateWords = read;
}

const wordsIn = (text: string): string[] => text.normalize("NFC").toLocaleLowerCase().replace(/[’‘]/g, "'").match(/[\p{L}\p{M}\p{N}_']+/gu) ?? [];

/** Whole things that go before the words are looked at, so that no piece of them is read as a word. */
const PIECES: readonly RegExp[] = [
  /[a-z][a-z0-9+.-]*:\/\/\S+/gi, // addresses, blob: and file: ones too
  /\b(?:blob|data|file|mailto):\S+/gi,
  /[^\s@]+@[^\s@]+/g, // emails and handles
  /(["'`“”„‟«»‹›‘’])(?:(?!\1)[^\n]){0,400}?["'`“”„‟«»‹›‘’](?![\p{L}\p{N}])/gu, // quoted
  /["“„«‹`][^\n]*/g, // a quote that never closes
  /(?:[a-z]:)?[\\/][^\n:;,"')\]]*/gi, // paths, spaces and all, to the next break
  /~\S*/g,
  /[^\s/\\]*\.[a-z][a-z0-9]{1,5}\b/gi, // file names and hosts
  /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g,
  /\S*[0-9a-f]{8,}\S*/gi, // hex
  /\S{25,}/g, // tokens, base64, ids
];

/**
 * What is left of an unknown error: its type if it is one the browser has, and its message with everything but common
 * technical words gone. The names and texts of the open project are looked up and taken out as well, in case they are
 * made of such words. When the project can't be looked at, only the type is kept.
 */
export function scrubError(error: unknown, words: PrivateWords | null = privateWords?.() ?? null): { type: string; text: string } {
  const source = error as { name?: unknown; message?: unknown } | null | undefined;
  const type = typeof source?.name === "string" && TYPES.has(source.name) ? source.name : "Error";
  const message = typeof error === "string" ? error : typeof source?.message === "string" ? source.message : "";
  if (!message || !words) return { type, text: "" };
  let line = message.split("\n")[0].slice(0, 400);
  // The project's own names first, whole: a name can hold spaces, dots and quotes that the patterns would cut in half.
  for (const name of [...words.names].filter((item) => item.trim().length > 1).sort((a, b) => b.length - a.length)) line = line.split(name).join(" … ");
  for (const piece of PIECES) line = line.replace(piece, " … ");
  const tokens = line.match(/[\p{L}\p{M}\p{N}_'’-]+|…|[^\s]/gu) ?? [];
  const nameWords = new Set(words.names.flatMap(wordsIn));
  const keep = tokens.map((token) => {
    const word = token.toLocaleLowerCase().replace(/’/g, "'");
    if (/^\d{1,3}$/.test(token)) return true;
    return LITTLE.has(word) || (VOCABULARY.has(word) && !nameWords.has(word));
  });
  // Three words in a row that are in their texts are theirs, however ordinary.
  const spots = tokens.flatMap((token, index) => (/[\p{L}\p{N}]/u.test(token) ? [{ index, word: token.toLocaleLowerCase().replace(/’/g, "'") }] : []));
  if (spots.length >= 2) {
    const theirs = new Set<string>();
    const short = new Set<string>();
    for (const text of words.texts) {
      const list = wordsIn(text);
      if (list.length === 2) short.add(`${list[0]} ${list[1]}`);
      for (let i = 0; i + 2 < list.length; i++) theirs.add(`${list[i]} ${list[i + 1]} ${list[i + 2]}`);
    }
    for (let i = 0; i + 1 < spots.length; i++) {
      if (short.has(`${spots[i].word} ${spots[i + 1].word}`)) for (const spot of [i, i + 1]) keep[spots[spot].index] = false;
    }
    for (let i = 0; i + 2 < spots.length; i++) {
      if (theirs.has(`${spots[i].word} ${spots[i + 1].word} ${spots[i + 2].word}`)) for (const spot of [i, i + 1, i + 2]) keep[spots[spot].index] = false;
    }
  }
  const out: string[] = [];
  tokens.forEach((token, index) => {
    const isWord = /[\p{L}\p{N}]/u.test(token);
    // One number is a code or a size; numbers side by side can be anyone's.
    const lonely = !/^\d/.test(token) || !(/^\d/.test(tokens[index - 1] ?? "") || /^\d/.test(tokens[index + 1] ?? "") || /^[-+()]$/.test(tokens[index - 1] ?? ""));
    if (isWord && keep[index] && lonely) out.push(token);
    else if (isWord || token === "…") { if (out.at(-1) !== "…") out.push("…"); }
  });
  const text = out.join(" ").slice(0, 120).trim();
  return { type, text: /[\p{L}\p{N}]/u.test(text) ? text : "" };
}

let actions: LoggedAction[] = [];
let errors: LoggedError[] = [];

const time = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const count = (value: unknown): number | undefined => (typeof value === "number" && Number.isInteger(value) && value > 0 && value < 100_000 ? value : undefined);

/** Reads back what a reload left, with the same rules as writing: anything that isn't on the lists is dropped. */
function restore(): void {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { actions?: unknown; errors?: unknown } | null;
    actions = (Array.isArray(saved?.actions) ? saved.actions : []).flatMap((item: Partial<LoggedAction> | null) =>
      item && time(item.at) && has(ACTIONS, item.did) ? [{ at: item.at, did: item.did, ...(count(item.count) ? { count: item.count } : {}) }] : []).slice(-ACTION_LIMIT);
    errors = (Array.isArray(saved?.errors) ? saved.errors : []).flatMap((item: Partial<LoggedError> | null): LoggedError[] => {
      if (!item || !time(item.at)) return [];
      if (has(ERRORS, item.kind)) return [{ at: item.at, kind: item.kind }];
      const again = scrubError({ name: item.type, message: item.text }, { names: [], texts: [] });
      return [{ at: item.at, type: again.type, text: again.text }];
    }).slice(-ERROR_LIMIT);
  } catch {
    actions = [];
    errors = [];
  }
}

function keep(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ actions, errors }));
  } catch {
    // Off or full: the log holds until the page closes.
  }
}

/** Something the person or Cobble did. Only a name from the list, and a count. */
export function noteAction(did: ActionKey, many?: number): void {
  if (!has(ACTIONS, did)) return;
  const at = Date.now();
  const last = actions.at(-1);
  const total = count(many);
  if (last?.did === did && at - last.at < SAME_MS) actions = [...actions.slice(0, -1), { at, did, ...(total ? { count: (last.count ?? 0) + total } : {}) }];
  else actions = [...actions, { at, did, ...(total ? { count: total } : {}) }].slice(-ACTION_LIMIT);
  keep();
}

/** An error we know. */
export function noteProblem(kind: ErrorKey): void {
  if (!has(ERRORS, kind)) return;
  const at = Date.now();
  if (errors.at(-1)?.kind === kind && at - errors.at(-1)!.at < 5_000) return;
  errors = [...errors, { at, kind }].slice(-ERROR_LIMIT);
  keep();
}

/** Any other error, cut down before it is written. Never throws. */
export function noteError(error: unknown): void {
  try {
    const { type, text } = scrubError(error);
    const at = Date.now();
    const last = errors.at(-1);
    if (last && last.type === type && last.text === text && at - last.at < 5_000) return;
    errors = [...errors, { at, type, text }].slice(-ERROR_LIMIT);
    keep();
  } catch {
    // The log must never make things worse.
  }
}

export const readProblemLog = (): { actions: readonly LoggedAction[]; errors: readonly LoggedError[] } => ({ actions, errors });

/** For tests: `again` reads the kept log back, as a reload does. */
export function resetProblemLog(again = false): void {
  actions = [];
  errors = [];
  if (again) restore();
  else try { sessionStorage.removeItem(KEY); } catch { /* Nothing kept. */ }
}

if (typeof sessionStorage !== "undefined") restore();

export const PROBLEM_REPORT = "cobble:problem-report";
/** Opens "Something wrong?" from anywhere. */
export function openProblemReport(): void {
  window.dispatchEvent(new Event(PROBLEM_REPORT));
}
