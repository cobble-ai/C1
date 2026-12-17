/**
 * Scores one transcribed clip against the script it was made from (eval/make-transcribe-set.mjs).
 *
 * wer: word error rate over the whole clip (substitutions + deletions + insertions over script words), after
 *      lower-casing, dropping punctuation and spelling numbers out.
 * medianStartError / worstStartError: for each sentence, how far the first matched word starts from where the
 *      sentence really starts, in seconds.
 * extraLines: words outside every sentence (by more than 0.5 s), which is what an invented line looks like.
 */
const NUMBERS = { 2: "two", 3: "three", 10: "ten", 23: "twenty three" };
export function normalise(text) {
  return String(text)
    .toLowerCase()
    .replace(/\d+/g, (n) => NUMBERS[n] ?? n)
    .replace(/[^a-z' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Levenshtein alignment over words; returns edits and, for each reference word, the index of its hypothesis match. */
function align(ref, hyp) {
  const rows = ref.length + 1;
  const cols = hyp.length + 1;
  const d = new Uint32Array(rows * cols);
  for (let i = 0; i < rows; i += 1) d[i * cols] = i;
  for (let j = 0; j < cols; j += 1) d[j] = j;
  for (let i = 1; i < rows; i += 1)
    for (let j = 1; j < cols; j += 1) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      d[i * cols + j] = Math.min(d[(i - 1) * cols + j] + 1, d[i * cols + j - 1] + 1, d[(i - 1) * cols + j - 1] + cost);
    }
  const match = new Array(ref.length).fill(-1);
  let i = ref.length;
  let j = hyp.length;
  while (i > 0 && j > 0) {
    const here = d[i * cols + j];
    if (ref[i - 1] === hyp[j - 1] && here === d[(i - 1) * cols + j - 1]) { match[i - 1] = j - 1; i -= 1; j -= 1; }
    else if (here === d[(i - 1) * cols + j - 1] + 1) { i -= 1; j -= 1; }
    else if (here === d[(i - 1) * cols + j] + 1) i -= 1;
    else j -= 1;
  }
  return { edits: d[rows * cols - 1], match };
}

export function scoreClip(truth, words) {
  const sentences = truth?.truth ?? [];
  // Hypothesis tokens, each keeping its word's time.
  const hyp = [];
  for (const word of words) for (const token of normalise(word.text)) hyp.push({ token, start: word.start, end: word.end });
  if (!sentences.length) return { wer: hyp.length ? 1 : 0, words: hyp.length, expectedWords: 0, extraLines: hyp.length };
  const ref = [];
  sentences.forEach((sentence, index) => normalise(sentence.text).forEach((token, k) => ref.push({ token, sentence: index, first: k === 0 })));
  // A 30-minute clip aligns in pieces would be faster, but 4,000 x 4,000 words is 16 M cells, fine.
  const { edits, match } = align(ref.map((r) => r.token), hyp.map((h) => h.token));
  const errors = [];
  ref.forEach((r, i) => {
    if (!r.first) return;
    // First word of the sentence that was matched (or the next matched word in that sentence).
    for (let k = i; k < ref.length && ref[k].sentence === r.sentence; k += 1) {
      if (match[k] >= 0) {
        const offset = k - i;
        errors.push(Math.abs(hyp[match[k]].start - sentences[r.sentence].start) - (offset ? 0 : 0));
        break;
      }
    }
  });
  errors.sort((a, b) => a - b);
  const extraLines = hyp.filter((h) => !sentences.some((s) => h.start >= s.start - 0.5 && h.start <= s.end + 0.5)).length;
  return {
    wer: +(edits / ref.length).toFixed(3),
    words: hyp.length,
    expectedWords: ref.length,
    sentencesTimed: errors.length,
    sentences: sentences.length,
    medianStartError: errors.length ? +errors[Math.floor(errors.length / 2)].toFixed(2) : null,
    worstStartError: errors.length ? +errors[errors.length - 1].toFixed(2) : null,
    extraLines,
  };
}
