/**
 * The shape of a script: an optional hook first, an optional end last, lines between. Pure.
 */
import type { PlanLine, PlanRole } from "./plan-types";

/** What is wrong with the order of roles, in plain words; null when it is fine. */
export function structureProblem(lines: readonly Pick<PlanLine, "role">[]): string | null {
  const hooks = lines.map((l, i) => (l.role === "hook" ? i : -1)).filter((i) => i >= 0);
  const ends = lines.map((l, i) => (l.role === "end" ? i : -1)).filter((i) => i >= 0);
  if (hooks.length > 1) return "There can be only one hook.";
  if (ends.length > 1) return "There can be only one end line.";
  if (hooks.length === 1 && hooks[0] !== 0) return "The hook must be the first line.";
  if (ends.length === 1 && ends[0] !== lines.length - 1) return "The end line must be the last line.";
  if (hooks.length === 1 && ends.length === 1 && lines.length === 1) return "A single line cannot be both the hook and the end.";
  return null;
}

/**
 * Roles after the lines moved: the first line is the hook when the script had a hook, the last is the
 * end when it had an end, and every other line is a plain line. Returns the roles by position.
 */
export function positionalRoles(count: number, hadHook: boolean, hadEnd: boolean): PlanRole[] {
  return Array.from({ length: count }, (_, i): PlanRole => (i === 0 && hadHook ? "hook" : i === count - 1 && hadEnd && count > 1 ? "end" : "line"));
}

/**
 * Moves the line with this id to be the hook (first), the end (last) or a plain line, demoting a hook or
 * end that was there. Returns the new order of ids and each line's role, or a problem.
 */
export function assignRole(
  lines: readonly Pick<PlanLine, "id" | "role">[],
  lineId: string,
  role: PlanRole,
): { ids: string[]; roles: Record<string, PlanRole> } | { problem: string } {
  const target = lines.find((l) => l.id === lineId);
  if (!target) return { problem: "That line is not in the script." };
  const rest = lines.filter((l) => l.id !== lineId);
  const roles: Record<string, PlanRole> = Object.fromEntries(lines.map((l) => [l.id, l.role]));
  let ids: string[];
  if (role === "hook") {
    for (const l of rest) if (l.role === "hook") roles[l.id] = "line";
    ids = [lineId, ...rest.map((l) => l.id)];
  } else if (role === "end") {
    for (const l of rest) if (l.role === "end") roles[l.id] = "line";
    ids = [...rest.map((l) => l.id), lineId];
  } else {
    ids = lines.map((l) => l.id);
  }
  roles[lineId] = role;
  return { ids, roles };
}
