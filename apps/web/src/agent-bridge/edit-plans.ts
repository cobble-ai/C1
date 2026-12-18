import type { Project } from "@openreel/core";

type Step = { type: string; params: Record<string, unknown> };
const r = (n: number) => Math.round(n * 1e6) / 1e6;

/** Clips that span `at` on any track: split there first, so a ripple insert never covers part of a clip. */
export function splitsAt(project: Project, at: number): Step[] {
  return project.timeline.tracks.flatMap((track) => track.clips)
    .filter((clip) => clip.startTime < at - 0.01 && clip.startTime + clip.duration > at + 0.01)
    .map((clip) => ({ type: "clip/split", params: { clipId: clip.id, time: at } }));
}

/** Everything from `at` on, later by `by`: the latest first, so each clip moves into room that is already free. */
export function rippleMoves(project: Project, at: number, by: number): Step[] {
  const clips = project.timeline.tracks.flatMap((track) => track.clips)
    .filter((clip) => clip.startTime >= at - 0.01)
    .sort((a, b) => b.startTime - a.startTime)
    .map((clip) => ({ type: "clip/move", params: { clipId: clip.id, startTime: r(clip.startTime + by) } }));
  const texts = (project.textClips ?? [])
    .filter((clip) => clip.startTime >= at - 0.01)
    .map((clip) => ({ type: "text/update", params: { clipId: clip.id, updates: { startTime: r(clip.startTime + by) } } }));
  return [...clips, ...texts];
}

export interface Match {
  mediaId: string;
  name: string;
  start: number;
  end: number;
  context: string;
}

const norm = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();

/** Where a phrase is said in each file's words (source seconds), with the sentence around it. */
export function searchWords(
  files: ReadonlyArray<{ mediaId: string; name: string; words: ReadonlyArray<{ text: string; start: number; end: number }> }>,
  query: string,
  limit = 20,
): Match[] {
  const wanted = norm(query).split(" ").filter(Boolean);
  if (!wanted.length) return [];
  const out: Match[] = [];
  for (const file of files) {
    const tokens = file.words.map((word) => norm(word.text));
    for (let index = 0; index + wanted.length <= tokens.length; index += 1) {
      if (!wanted.every((part, offset) => tokens[index + offset] === part || (offset === wanted.length - 1 && tokens[index + offset].startsWith(part)))) continue;
      const last = index + wanted.length - 1;
      let from = index;
      while (from > 0 && index - from < 12 && !/[.!?]$/.test(file.words[from - 1].text.trim())) from -= 1;
      let to = last;
      while (to < file.words.length - 1 && to - last < 12 && !/[.!?]$/.test(file.words[to].text.trim())) to += 1;
      out.push({
        mediaId: file.mediaId,
        name: file.name,
        start: file.words[index].start,
        end: file.words[last].end,
        context: file.words.slice(from, to + 1).map((word) => word.text.trim()).join(" "),
      });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Dead air before the first word and after the last, keeping `edge` seconds. */
export function edgeCuts(words: ReadonlyArray<{ start: number; end: number }>, contentEnd: number, edge: number): Array<{ start: number; end: number }> {
  if (!words.length) return [];
  const first = Math.min(...words.map((word) => word.start));
  const last = Math.max(...words.map((word) => word.end));
  const cuts: Array<{ start: number; end: number }> = [];
  if (first - edge > 0.05) cuts.push({ start: 0, end: r(first - edge) });
  if (contentEnd - (last + edge) > 0.05) cuts.push({ start: r(last + edge), end: r(contentEnd) });
  return cuts;
}
