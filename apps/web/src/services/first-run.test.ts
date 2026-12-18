import "../test/install-local-storage-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { agentReachable, clearSkippedSetup, missingSetup, setupDue, skipSetup, type SetupFacts } from "./first-run";

const facts = (extra: Partial<SetupFacts> = {}): SetupFacts => ({ status: "paired", agents: [], skills: [], cli: null, ...extra });

beforeEach(() => localStorage.clear());

describe("what setup finds missing", () => {
  it("nothing when an agent is reachable and the skill is installed", () => {
    expect(missingSetup(facts({ agents: ["Claude Code"], skills: ["Claude Code"] }))).toEqual([]);
  });
  it("the agent, when the companion is not there", () => {
    expect(missingSetup(facts({ status: "offline", skills: ["Claude Code"] }))).toEqual(["agent"]);
    expect(agentReachable(facts({ status: "connecting", agents: ["Claude Code"] }))).toBe(false);
  });
  it("the agent, when paired but none has checked in", () => {
    expect(missingSetup(facts({ skills: ["Claude Code"] }))).toEqual(["agent"]);
  });
  it("an agent the companion can run counts as reachable", () => {
    expect(agentReachable(facts({ cli: { type: "agent-cli", state: "ready", name: "Claude Code" } as never }))).toBe(true);
  });
  it("the skill, when the agent is connected without it", () => {
    expect(missingSetup(facts({ agents: ["Claude Code"] }))).toEqual(["skill"]);
  });
});

describe("skipping", () => {
  it("is due until skipped, and stays quiet while only skipped things are missing", () => {
    expect(setupDue(["agent", "skill"])).toBe(true);
    skipSetup(["agent", "skill"]);
    expect(setupDue(["agent", "skill"])).toBe(false);
    expect(setupDue(["skill"])).toBe(false);
  });
  it("comes back for something that was not skipped", () => {
    skipSetup(["skill"]);
    expect(setupDue(["agent", "skill"])).toBe(true);
  });
  it("is never due with nothing missing, and clearing forgets the skip", () => {
    expect(setupDue([])).toBe(false);
    skipSetup(["agent"]);
    clearSkippedSetup();
    expect(setupDue(["agent"])).toBe(true);
  });
});
