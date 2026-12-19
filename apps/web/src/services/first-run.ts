import type { AgentCliStatus } from "@openreel/agent-bridge/protocol";
import { hostedEditor } from "./hosted";

/** Dispatched on window (Help > Set up Cobble) to show the setup screen again. */
export const SHOW_SETUP = "cobble:setup";

const SKIPPED_KEY = "cobble-setup-skipped";

/** What the setup screen can find missing. */
export type SetupItem = "agent" | "skill";

/** What the bridge says (a subset of its snapshot, so this can be tested without a socket). */
export interface SetupFacts {
  status: "offline" | "connecting" | "paired" | "refused" | "impostor";
  /** Agents that checked in through the companion. */
  agents: readonly string[];
  /** Agents the editing skill is installed for. */
  skills: readonly string[];
  /** What the companion found when it looked for an agent that can run. */
  cli: AgentCliStatus | null;
}

/** Started by `pnpm cobble`, on the hosted editor, or a test that asks for it. Anywhere else there is no companion to wait for. */
export function setupWanted(): boolean {
  const search = typeof window === "undefined" ? "" : window.location.search;
  return import.meta.env?.VITE_COBBLE === "1" || new URLSearchParams(search).has("firstRun") || (typeof window !== "undefined" && hostedEditor());
}

/**
 * Whether an agent is reachable: it checked in through the companion, or the companion found one that can run.
 * The same facts the green "Connected" line under the chat is made from.
 */
export function agentReachable(facts: SetupFacts): boolean {
  return facts.status === "paired" && (facts.agents.length > 0 || facts.cli?.state === "ready");
}

/** What is missing right now. Empty when an agent is reachable and the editing skill is installed. */
export function missingSetup(facts: SetupFacts): SetupItem[] {
  const missing: SetupItem[] = [];
  if (!agentReachable(facts)) missing.push("agent");
  if (facts.skills.length === 0) missing.push("skill");
  return missing;
}

function skippedItems(): SetupItem[] {
  try {
    const value = JSON.parse(localStorage.getItem(SKIPPED_KEY) ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter((item): item is SetupItem => item === "agent" || item === "skill") : [];
  } catch {
    return [];
  }
}

/** "Skip for now": these items are not asked about again until something else is missing. */
export function skipSetup(items: readonly SetupItem[]): void {
  try { localStorage.setItem(SKIPPED_KEY, JSON.stringify([...new Set([...skippedItems(), ...items])])); } catch { /* asked again next time */ }
}

export function clearSkippedSetup(): void {
  try { localStorage.removeItem(SKIPPED_KEY); } catch { /* nothing to do */ }
}

/** Whether the screen is due: something is missing that the person has not already skipped. */
export function setupDue(missing: readonly SetupItem[]): boolean {
  if (!missing.length) return false;
  const skipped = skippedItems();
  return missing.some((item) => !skipped.includes(item));
}
