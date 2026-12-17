/**
 * Trial reels: a test matrix over a few variables, the CSV beside its exports, the results the person types or
 * pastes in after posting by hand, and what won. Pure: no store, no DOM, so every rule here has a unit test.
 */

export type TrialVariable = "hook" | "opening" | "length" | "pace" | "captions" | "firstFrame" | "overlay";

export const VARIABLES: readonly TrialVariable[] = ["hook", "opening", "length", "pace", "captions", "firstFrame", "overlay"];

export const VARIABLE_LABEL: Record<TrialVariable, string> = {
  hook: "Hook",
  opening: "Opening line",
  length: "Length",
  pace: "Pace",
  captions: "Caption style",
  firstFrame: "First frame",
  overlay: "Overlay",
};

/** How a helper should make one level of a variable, with the one Cobble tool that does it. */
export const VARIABLE_HOW: Record<TrialVariable, string> = {
  hook: "edit_opening with this kind of hook",
  opening: "edit_opening with this line",
  length: "edit_keep or edit_cut to this length, keeping the story order",
  pace: "edit_pace at this rate",
  captions: "edit_captions with this one setting",
  firstFrame: "edit_trim or edit_reorder so the video starts on this frame",
  overlay: "place_overlay_template or remove_code_overlay, as this says",
};

export interface TrialLevel {
  /** Short words for the card and the file name, such as "Question" or "30 s". */
  label: string;
  /** What to do, if the label is not enough, such as "Opens with: What if editing took one minute?". */
  detail?: string;
}

export interface TrialFactor {
  variable: TrialVariable;
  levels: TrialLevel[];
}

export interface TrialCell {
  /** 1-based, in matrix order. */
  index: number;
  /** One level per factor, keyed by variable. */
  levels: Partial<Record<TrialVariable, TrialLevel>>;
  /** Short name, at most 40 characters: names the version and the exported file. */
  name: string;
  /** One line for create_variations and the card: only the asked variables. */
  spec: string;
}

export const MAX_CELLS = 8;

export function checkMatrix(factors: readonly TrialFactor[]): string | null {
  if (!factors.length) return "Pick at least one variable to test.";
  const seen = new Set<TrialVariable>();
  for (const factor of factors) {
    if (!VARIABLES.includes(factor.variable)) return `There is no variable called ${String(factor.variable)}.`;
    if (seen.has(factor.variable)) return `${VARIABLE_LABEL[factor.variable]} is listed twice.`;
    seen.add(factor.variable);
    const labels = factor.levels.map((level) => level.label.trim().toLowerCase());
    if (labels.length < 2) return `${VARIABLE_LABEL[factor.variable]} needs at least two options to compare.`;
    if (labels.some((label) => !label)) return `Every option for ${VARIABLE_LABEL[factor.variable]} needs a name.`;
    if (new Set(labels).size !== labels.length) return `Two options for ${VARIABLE_LABEL[factor.variable]} have the same name.`;
  }
  const count = factors.reduce((product, factor) => product * factor.levels.length, 1);
  if (count > MAX_CELLS) return `That makes ${count} versions; the most is ${MAX_CELLS}. Test fewer options at once.`;
  return null;
}

const levelText = (variable: TrialVariable, level: TrialLevel) =>
  `${VARIABLE_LABEL[variable]}: ${level.detail?.trim() || level.label.trim()}`;

/** Every combination, the first factor changing slowest. "3 hooks × 2 lengths" is six cells. */
export function buildMatrix(factors: readonly TrialFactor[]): TrialCell[] {
  const problem = checkMatrix(factors);
  if (problem) throw new Error(problem);
  let combos: Array<Partial<Record<TrialVariable, TrialLevel>>> = [{}];
  for (const factor of factors) {
    combos = combos.flatMap((combo) => factor.levels.map((level) => ({ ...combo, [factor.variable]: level })));
  }
  return combos.map((levels, i) => {
    const parts = factors.map((factor) => levels[factor.variable]!);
    return {
      index: i + 1,
      levels,
      name: parts.map((level) => level.label.trim()).join(" · ").slice(0, 40),
      spec: factors.map((factor) => levelText(factor.variable, levels[factor.variable]!)).join("; ").slice(0, 160),
    };
  });
}

/** The variables on which two cells differ. In a matrix, every pair differs only in asked variables. */
export function differences(a: TrialCell, b: TrialCell): TrialVariable[] {
  return VARIABLES.filter((variable) => (a.levels[variable]?.label ?? null) !== (b.levels[variable]?.label ?? null));
}

/** "3 hooks × 2 lengths". */
export function describeMatrix(factors: readonly TrialFactor[]): string {
  return factors.map((factor) => `${factor.levels.length} ${VARIABLE_LABEL[factor.variable].toLowerCase()}${factor.levels.length === 1 ? "" : "s"}`).join(" × ");
}

/** A file name safe on every system, from the set and the cell. */
export function trialFileName(setName: string, cell: TrialCell, extension = "mp4"): string {
  const safe = (text: string) =>
    text
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, " ")
      .trim()
      .replace(/\s+/g, "-")
      .toLowerCase();
  const n = String(cell.index).padStart(2, "0");
  return `${safe(setName) || "trial"}-${n}-${safe(cell.name) || "version"}.${extension}`.slice(0, 120);
}

export interface TrialSetForCsv {
  name: string;
  factors: readonly TrialFactor[];
  cells: readonly (TrialCell & { versionId?: string; file?: string })[];
}

function csvField(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** trial-set.csv: one row per file, a column per tested variable, and what differs in words. */
export function trialSetCsv(set: TrialSetForCsv): string {
  const header = ["file", "version", "name", ...set.factors.map((factor) => VARIABLE_LABEL[factor.variable]), "what differs"];
  const rows = set.cells.map((cell) => [
    cell.file ?? trialFileName(set.name, cell),
    cell.versionId ?? "",
    cell.name,
    ...set.factors.map((factor) => cell.levels[factor.variable]?.label ?? ""),
    cell.spec,
  ]);
  return [header, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

/* ------------------------------------------------------------------------------------------------ results */

export interface TrialResult {
  views: number;
  /** Seconds. */
  avgWatchSeconds: number;
  shares: number;
  saves: number;
}

function numberOf(raw: string): number | null {
  const match = raw.trim().match(/^([\d.,]+)\s*([kKmM])?/);
  if (!match) return null;
  let digits = match[1];
  // "1,234" is a thousands separator; "1,5" with one or two digits after is a decimal comma.
  if (/,\d{1,2}$/.test(digits) && !digits.includes(".")) digits = digits.replace(",", ".");
  else digits = digits.replace(/,/g, "");
  const value = Number(digits);
  if (!Number.isFinite(value)) return null;
  const scale = match[2] ? (match[2].toLowerCase() === "k" ? 1_000 : 1_000_000) : 1;
  return Math.round(value * scale * 100) / 100;
}

function secondsOf(raw: string): number | null {
  const text = raw.trim().toLowerCase();
  const clock = text.match(/^(\d+):(\d{1,2})(?:\.\d+)?/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  let total = 0;
  let found = false;
  for (const part of text.matchAll(/([\d.,]+)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)\b/g)) {
    const value = numberOf(part[1]);
    if (value === null) continue;
    found = true;
    const unit = part[2][0];
    total += unit === "h" ? value * 3600 : unit === "m" ? value * 60 : value;
  }
  if (found) return Math.round(total * 10) / 10;
  const plain = numberOf(text);
  return plain;
}

const LABELS: Array<[keyof TrialResult, RegExp]> = [
  ["avgWatchSeconds", /^(average watch time|avg\.? watch time|average view duration|watch time \(average\))\b/i],
  ["views", /^(views|plays|reels? plays|initial plays)\b/i],
  ["shares", /^(shares|sends)\b/i],
  ["saves", /^saves\b/i],
];

/**
 * Read what someone pasted from Instagram's insights screen (or typed): "Views 1,204", "Average watch time 6 sec",
 * "Shares 12", "Saves 30", with the number on the same line or the next. Only the four numbers are kept.
 */
export function parseInsights(text: string): Partial<TrialResult> {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const out: Partial<TrialResult> = {};
  for (let i = 0; i < lines.length; i++) {
    for (const [key, pattern] of LABELS) {
      const match = lines[i].match(pattern);
      if (!match || out[key] !== undefined) continue;
      let rest = lines[i].slice(match[0].length).replace(/^[\s:=-]+/, "");
      if (!rest && i + 1 < lines.length) rest = lines[i + 1];
      const value = key === "avgWatchSeconds" ? secondsOf(rest) : numberOf(rest);
      if (value !== null) out[key] = value;
      break;
    }
  }
  return out;
}

export function checkResult(result: Partial<TrialResult>): string | null {
  for (const key of ["views", "avgWatchSeconds", "shares", "saves"] as const) {
    const value = result[key];
    if (value === undefined || !Number.isFinite(value) || value < 0) return `Missing or wrong ${key === "avgWatchSeconds" ? "average watch time" : key}.`;
  }
  if ((result.shares ?? 0) + (result.saves ?? 0) > (result.views ?? 0) * 10) return "Shares and saves look too high for the views. Check the numbers.";
  return null;
}

/** Fewer views than this on one side of a comparison and the result is noise. */
export const SMALL_VIEWS = 1_000;
/** Watch times closer than this (as a share of the better one) are a tie. */
export const CLOSE_WATCH = 0.1;

export interface LevelScore {
  label: string;
  versions: number;
  views: number;
  /** Views-weighted average, seconds. */
  avgWatchSeconds: number;
  /** Shares plus saves per 1,000 views. */
  actionsPerThousand: number;
}

export interface VariableVerdict {
  variable: TrialVariable;
  levels: LevelScore[];
  winner: string | null;
  runnerUp: string | null;
  /** "Question hooks won: 6.1 s average watch time against 4.8 s for Bold claim." */
  sentence: string;
  /** Present when the numbers are too small, or too close, to mean anything. */
  warning: string | null;
  /** True when the result can go into the style. */
  conclusive: boolean;
}

/** Two-proportion z for shares+saves per view. */
function zOf(a: LevelScore, b: LevelScore): number {
  const pa = a.actionsPerThousand / 1000;
  const pb = b.actionsPerThousand / 1000;
  const pooled = (pa * a.views + pb * b.views) / Math.max(1, a.views + b.views);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / Math.max(1, a.views) + 1 / Math.max(1, b.views)));
  return se > 0 ? (pa - pb) / se : 0;
}

const oneDecimal = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/**
 * Which option of each tested variable did best. Watch time decides (it is what the person can change with an
 * edit); shares and saves per 1,000 views are reported beside it, and they decide only a watch-time tie.
 */
export function judge(
  factors: readonly TrialFactor[],
  cells: readonly TrialCell[],
  results: ReadonlyMap<number, TrialResult> | Record<number, TrialResult>,
): VariableVerdict[] {
  const get = (index: number) => (results instanceof Map ? results.get(index) : (results as Record<number, TrialResult>)[index]);
  return factors.map((factor) => {
    const levels: LevelScore[] = factor.levels.map((level) => {
      const mine = cells.filter((cell) => cell.levels[factor.variable]?.label === level.label).map((cell) => get(cell.index)).filter((r): r is TrialResult => !!r);
      const views = mine.reduce((sum, r) => sum + r.views, 0);
      const watch = views ? mine.reduce((sum, r) => sum + r.avgWatchSeconds * r.views, 0) / views : 0;
      const actions = mine.reduce((sum, r) => sum + r.shares + r.saves, 0);
      return { label: level.label, versions: mine.length, views, avgWatchSeconds: watch, actionsPerThousand: views ? (actions / views) * 1000 : 0 };
    });
    const name = VARIABLE_LABEL[factor.variable].toLowerCase();
    const missing = levels.filter((level) => level.versions === 0);
    if (missing.length) {
      return {
        variable: factor.variable,
        levels,
        winner: null,
        runnerUp: null,
        sentence: `No winner for ${name} yet: no results for ${missing.map((level) => level.label).join(", ")}.`,
        warning: null,
        conclusive: false,
      };
    }
    const ranked = [...levels].sort((a, b) => b.avgWatchSeconds - a.avgWatchSeconds || b.actionsPerThousand - a.actionsPerThousand);
    let [best, next] = ranked;
    const gap = best.avgWatchSeconds > 0 ? (best.avgWatchSeconds - next.avgWatchSeconds) / best.avgWatchSeconds : 0;
    const tieOnWatch = gap < CLOSE_WATCH;
    if (tieOnWatch && next.actionsPerThousand > best.actionsPerThousand) [best, next] = [next, best];
    const z = Math.abs(zOf(best, next));
    const small = levels.filter((level) => level.views < SMALL_VIEWS);
    const warnings: string[] = [];
    if (small.length) {
      warnings.push(
        `Too few views to trust: ${small.map((level) => `${level.label} has ${level.views.toLocaleString("en")}`).join(", ")}; aim for ${SMALL_VIEWS.toLocaleString("en")} or more each.`,
      );
    }
    if (tieOnWatch && z < 1.96) warnings.push(`${best.label} and ${next.label} are too close to call; this could be chance.`);
    if (levels.every((level) => level.versions < 2) && factors.length === 1 && !small.length) {
      warnings.push("Each option was posted once, so one lucky post can decide it. Run it again to be sure.");
    }
    const sentence = tieOnWatch
      ? `${best.label} edged ${next.label} on ${name}: about the same watch time (${oneDecimal(best.avgWatchSeconds)} s against ${oneDecimal(next.avgWatchSeconds)} s), more shares and saves (${oneDecimal(best.actionsPerThousand)} against ${oneDecimal(next.actionsPerThousand)} per 1,000 views).`
      : `${best.label} won on ${name}: ${oneDecimal(best.avgWatchSeconds)} s average watch time against ${oneDecimal(next.avgWatchSeconds)} s for ${next.label}, with ${oneDecimal(best.actionsPerThousand)} shares and saves per 1,000 views against ${oneDecimal(next.actionsPerThousand)}.`;
    const conclusive = !small.length && !(tieOnWatch && z < 1.96);
    return { variable: factor.variable, levels, winner: best.label, runnerUp: next.label, sentence, warning: warnings.join(" ") || null, conclusive };
  });
}

/* ------------------------------------------------------------------------------------------- preferences */

/** What past tests taught, kept in the person's style. */
export interface TrialPreference {
  variable: TrialVariable;
  /** The option that has won more of the tests between these two. */
  better: string;
  worse: string;
  wins: number;
  tests: number;
  updatedAt: number;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Add one test's verdict. A tie or a small sample changes nothing. */
export function addVerdict(preferences: readonly TrialPreference[], verdict: VariableVerdict, now = Date.now()): TrialPreference[] {
  if (!verdict.conclusive || !verdict.winner || !verdict.runnerUp) return [...preferences];
  const winner = verdict.winner;
  const loser = verdict.runnerUp;
  const at = preferences.findIndex(
    (p) => p.variable === verdict.variable && ((same(p.better, winner) && same(p.worse, loser)) || (same(p.better, loser) && same(p.worse, winner))),
  );
  if (at < 0) return [...preferences, { variable: verdict.variable, better: winner, worse: loser, wins: 1, tests: 1, updatedAt: now }];
  const old = preferences[at];
  const betterWon = same(old.better, winner);
  let next: TrialPreference = { ...old, wins: old.wins + (betterWon ? 1 : 0), tests: old.tests + 1, updatedAt: now };
  // The other option now leads: swap so "better" is always the one ahead.
  if (next.wins * 2 < next.tests) next = { ...next, better: old.worse, worse: old.better, wins: next.tests - next.wins };
  return preferences.map((p, i) => (i === at ? next : p));
}

/** "Question hooks beat Bold claim, 3 of 3 tests." */
export function describePreference(p: TrialPreference): string {
  return `${VARIABLE_LABEL[p.variable]}: ${p.better} beat ${p.worse}, ${p.wins} of ${p.tests} test${p.tests === 1 ? "" : "s"}.`;
}

export interface PastTest {
  factors: readonly TrialFactor[];
  verdicts: readonly VariableVerdict[];
}

/** What to test next, in one or two plain sentences, from past tests and what the style has learned. */
export function suggestNext(past: readonly PastTest[], preferences: readonly TrialPreference[]): { variable: TrialVariable; reason: string } {
  const tested = new Set(past.flatMap((test) => test.factors.map((factor) => factor.variable)));
  const unsure = past.flatMap((test) => test.verdicts).filter((verdict) => !verdict.conclusive);
  const lastUnsure = unsure[unsure.length - 1];
  if (lastUnsure) {
    return {
      variable: lastUnsure.variable,
      reason: `Run ${VARIABLE_LABEL[lastUnsure.variable].toLowerCase()} again: last time ${lastUnsure.warning ? lastUnsure.warning.charAt(0).toLowerCase() + lastUnsure.warning.slice(1) : "it was not clear"}`,
    };
  }
  // The hook matters most in a reel's first seconds, then how long it runs; the rest are smaller.
  const order: TrialVariable[] = ["hook", "length", "opening", "firstFrame", "captions", "pace", "overlay"];
  const fresh = order.find((variable) => !tested.has(variable));
  if (fresh) return { variable: fresh, reason: `${VARIABLE_LABEL[fresh]} has not been tested yet.` };
  const weakest = [...preferences].sort((a, b) => a.tests - b.tests)[0];
  if (weakest) {
    return { variable: weakest.variable, reason: `${describePreference(weakest)} Test it again against a new option to be sure.` };
  }
  return { variable: "hook", reason: "Start with the hook: it decides whether anyone watches past the first seconds." };
}
