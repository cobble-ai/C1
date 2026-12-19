import { describe, expect, it } from "vitest";
import type { AgentCliStatus } from "@openreel/agent-bridge/protocol";
import { AGENT_CHECK_GRACE_MS, pillState } from "./ConnectionPill";

const cli = (state: AgentCliStatus["state"]): AgentCliStatus => ({ type: "agent-cli", state, name: "Claude Code" });

describe("the connection pill", () => {
  it("maps every bridge state to one of three", () => {
    const table: Array<[Parameters<typeof pillState>[0]["status"], string[], AgentCliStatus | null, number, string]> = [
      ["offline", [], null, 0, "not-connected"],
      ["connecting", [], null, 0, "connecting"],
      ["refused", [], null, 0, "not-connected"],
      ["impostor", [], null, 0, "not-connected"],
      ["paired", [], null, 0, "connecting"],
      ["paired", [], null, AGENT_CHECK_GRACE_MS, "not-connected"],
      ["paired", [], cli("checking"), AGENT_CHECK_GRACE_MS * 3, "connecting"],
      ["paired", [], cli("ready"), 0, "connected"],
      ["paired", [], cli("missing"), 0, "not-connected"],
      ["paired", [], cli("signed-out"), 0, "not-connected"],
      ["paired", ["Claude Code"], null, 0, "connected"],
      ["paired", ["Codex"], cli("missing"), 0, "connected"],
      ["offline", [], cli("ready"), 0, "not-connected"],
    ];
    for (const [status, agents, agentCli, ms, want] of table) {
      expect(pillState({ status, agents }, agentCli, ms), `${status} ${agents} ${agentCli?.state} ${ms}`).toBe(want);
    }
  });

  it("a retry after the bridge was not found stays not connected, so the pill does not flicker", () => {
    expect(pillState({ status: "connecting", agents: [] }, null, 0, true)).toBe("not-connected");
    expect(pillState({ status: "paired", agents: [] }, cli("ready"), 0, true)).toBe("connected");
  });
});
