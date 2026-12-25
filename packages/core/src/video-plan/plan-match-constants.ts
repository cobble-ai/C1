/**
 * Every threshold and margin the plan matcher uses, in one place.
 *
 * How they were tuned (prompt 11, part 5): on the generated plan shoot (eval/make-plan-shoot.mjs, its key in
 * eval/plan-shoot/key.json) and on the scripted eval shoots (eval/shoots/scripted-desk.json, retakes.json), with
 * transcripts built from the shoots' manifests (each spoken piece's words spread over the piece by their length,
 * as eval has always done) and, for the generated shoot, also with the on-device whisper.cpp transcript.
 * The values were set from first principles below, then checked on those shoots; none of them was moved to make a
 * score pass. `eval/plan-score.ts` reports the numbers; `reference/p11-decisions.md` keeps them.
 */

/** Alignment points: a word said as written. */
export const ALIGN_MATCH = 2;
/** A word said differently (a near spelling, a plural) earns its similarity times ALIGN_MATCH. */
export const ALIGN_MISMATCH = -1;
/** A transcript word inside the span that the line does not have (a repeat, an aside). */
export const ALIGN_INSERT = -1;
/** A line word the attempt skipped. */
export const ALIGN_DELETE = -1;
/**
 * Silence inside an attempt costs this many points per second beyond ALIGN_PAUSE_FREE_SECONDS, at most
 * ALIGN_PAUSE_MAX_COST, so one span never bridges two attempts across a long gap (a whole attempt beats stitching).
 */
export const ALIGN_PAUSE_FREE_SECONDS = 1.0;
export const ALIGN_PAUSE_COST_PER_SECOND = 1.0;
export const ALIGN_PAUSE_MAX_COST = 3;

/** Two spellings count as the same word at this similarity or more (1 - edit distance / longer length). */
export const FUZZY_MIN_SIMILARITY = 0.75;
/** What a near spelling is worth, as a fraction of an exact word. */
export const FUZZY_WORTH = 0.6;
/** Only words at least this long are compared by spelling (short words differ by one letter: "a" / "i"). */
export const FUZZY_MIN_LENGTH = 4;

/**
 * A line's first or last word said unclearly, heard right beside the words that matched ("23 usups" for "23 users"):
 * at least this alike, at most this far away, and at most this many words at either end (prompt 29, real clips).
 */
export const IN_PLACE_MIN_SIMILARITY = 0.5;
export const IN_PLACE_MAX_GAP_SECONDS = 0.3;
export const IN_PLACE_MAX_WORDS = 2;

/**
 * An attempt is a candidate when it says at least this share of the line's words, in order, and at least
 * CANDIDATE_MIN_WORDS of them (lines shorter than that need all their words). Below it, it is noise: a common
 * phrase, or a start that stopped after two words.
 */
export const CANDIDATE_MIN_COVERAGE = 0.5;
export const CANDIDATE_MIN_WORDS = 3;

/** The prompt's rule: an attempt is complete when it says at least 90% of the line's words, in order. */
export const COMPLETE_COVERAGE = 0.9;

/**
 * Two complete attempts whose scores differ by this much or less are as good as each other, and the later one wins
 * (the playbook: the last complete attempt is the keeper). Exact repeats score the same.
 */
export const SCORE_TIE = 0.02;

/**
 * "Pick one": the top two attempts are both complete, their scores are within CHOOSE_MARGIN, and Cobble's rules
 * point different ways (the cleaner one is not the last one). When the rules agree, the line is Matched.
 * 0.15 lets one repeated word in a 10-word line (score 10/11 = 0.91) still ask, while a stumble-heavy attempt
 * (two repeats or more, or a long pause inside) does not.
 */
export const CHOOSE_MARGIN = 0.15;

/**
 * When no attempt is complete, the best partial one that says at least this share of the line is still offered,
 * as "Pick one": it may have been cut short, so the person confirms it. Below it the line is Missing.
 */
export const PARTIAL_OFFER_COVERAGE = 0.6;

/** Silence inside an attempt that is not counted against it (a breath, a comma). */
export const CLOSENESS_PAUSE_FREE_SECONDS = 1.0;
/** Closeness falls as 1 / (1 + excess / scale): this many seconds of extra silence inside an attempt halve it. */
export const CLOSENESS_PAUSE_SCALE_SECONDS = 4;

/** Confidence of a line left to the person (status "choose") is its pick's score times this. */
export const CHOOSE_CONFIDENCE_FACTOR = 0.7;

/** Candidates kept on a line (the picker shows them first). */
export const MAX_CANDIDATES = 6;
/** Attempts looked for in one clip for one line before giving up (a 30-minute ramble). */
export const MAX_ATTEMPTS_PER_CLIP = 24;

/** "like" is a filler only when it opens an utterance: after this much silence, a sentence end, or the clip start. */
export const UTTERANCE_BREAK_SECONDS = 0.35;

/** A line with no speech span (a silent shot, or Missing) still needs a picture this long. */
export const DEFAULT_PICTURE_SECONDS = 4;

/** Picture by description or file name: at least this many shared content words, and strictly more than the next clip. */
export const PICTURE_MIN_SHARED_WORDS = 1;

/** Clip kinds (until a person or Part 4 sets them): words cover more than this share of a clip's length → Talking. */
export const TALKING_SPEECH_SHARE = 0.3;
