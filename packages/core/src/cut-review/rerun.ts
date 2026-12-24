/** Prompt 25, part 2: what a rerun says, and what Ignore remembers. */
import type { Finding } from "./review-types";

/**
 * A new first watch words things its own way and may be a second off, so its findings keep the id of an earlier one of
 * the same kind within 2 s. Measured lenses keep their ids by themselves.
 */
export function keepIds(before: readonly Finding[], after: readonly Finding[]): Finding[] {
  const free = [...before];
  return after.map((finding) => {
    if (finding.lens !== "viewer") return finding;
    const at = free.findIndex((old) => old.id === finding.id || (old.lens === "viewer" && old.kind === finding.kind && Math.abs(old.at - finding.at) <= 2));
    if (at < 0) return finding;
    const [old] = free.splice(at, 1);
    return { ...finding, id: old.id };
  });
}

export const openFindings = (findings: readonly Finding[], ignored: Readonly<Record<string, unknown>>): Finding[] => findings.filter((finding) => !(finding.id in ignored));

/** "3 fixed, 1 left": what was open before and is gone now, and everything still open. An ignored one counts in neither. */
export function rerunCounts(before: readonly Finding[], after: readonly Finding[], ignored: Readonly<Record<string, unknown>>): { fixed: number; left: number } {
  const now = new Set(after.map((finding) => finding.id));
  return { fixed: openFindings(before, ignored).filter((finding) => !now.has(finding.id)).length, left: openFindings(after, ignored).length };
}
