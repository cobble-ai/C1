/**
 * Scores a variations request: does each version differ from the main one in
 * exactly what was asked? The comparison is the existing one, snap.ts
 * versionChanges. It does not look at caption style, so a "bigger captions"
 * variation must be "none" there and differ only in the caption size, and every
 * other variation must leave the caption style alone.
 */
import { versionChanges, type EditorState, type Manifest } from "./snap.ts";
import type { AnswerKey } from "./score.ts";

export type Ask = "question" | "claim" | "pace" | "captions";
interface Styled { id: string; name: string; opening: string; captions: { style: string }[] }

export function scoreVariations(state: EditorState, mainBefore: string, mainAfter: string, asks: Ask[], manifest: Manifest, key: AnswerKey) {
  const changes = versionChanges(state, manifest, key);
  const [main, ...rest] = state.versions as unknown as Styled[];
  const look = (version: Styled) => JSON.stringify(version.captions.map((cue) => cue.style));
  const size = (version: Styled) => Number(JSON.parse(version.captions[0]?.style || "[]")[1] ?? 0);
  const sizeless = (version: Styled) => JSON.stringify(version.captions.map((cue) => { const style = JSON.parse(cue.style || "[]"); style[1] = 0; return style; }));
  const fits = (version: Styled, ask: Ask): boolean => {
    const change = changes[version.id];
    if (ask === "captions") return change === "none" && size(version) > size(main) && sizeless(version) === sizeless(main);
    if (look(version) !== look(main)) return false;
    if (ask === "pace") return change === "pace";
    return change === "opening" && version.opening.trim().endsWith("?") === (ask === "question");
  };
  // Every ask must be met by a version of its own.
  const left = [...rest];
  const checks = asks.map((ask) => {
    const index = left.findIndex((version) => fits(version, ask));
    const version = index >= 0 ? left.splice(index, 1)[0] : undefined;
    return { ask, pass: version !== undefined, version: version?.id ?? null };
  });
  return {
    score: checks.filter((check) => check.pass).length / asks.length,
    checks,
    extraVersions: left.map((version) => version.id),
    mainUntouched: mainBefore === mainAfter,
    changes,
  };
}
