import { describe, expect, it, vi } from "vitest";

vi.mock("./client", () => ({
  agentCommands: () => ({ claude: "" }),
  MANAGED: false,
  copyConnectCommand: async () => true,
  getBridgeSnapshot: () => ({ status: "offline" }),
  rotateBridgeToken: () => undefined,
  startAgentBridge: () => () => undefined,
  subscribeBridge: () => () => undefined,
  onCompanionControl: () => () => undefined,
  sendToCompanion: () => true,
}));

const { connectionLine } = await import("./AgentBridgeChip");

type Snapshot = Parameters<typeof connectionLine>[0];
const snap = (status: string) => ({ status, managed: false, agents: [] }) as unknown as Snapshot;

describe("connection line", () => {
  it("is green and names the agent when paired and the agent can run", () => {
    expect(connectionLine(snap("paired"), { type: "agent-cli", state: "ready", kind: "claude", name: "Claude Code" }))
      .toEqual({ ok: true, text: "Connected · Claude Code" });
  });

  it("gives the reason when it is not", () => {
    expect(connectionLine(snap("offline"), null)).toEqual({ ok: false, text: "No agent connected" });
    expect(connectionLine(snap("paired"), { type: "agent-cli", state: "missing" } as never))
      .toEqual({ ok: false, text: "Paired · Claude Code is not installed" });
    expect(connectionLine(snap("paired"), { type: "agent-cli", state: "checking" } as never).ok).toBe(false);
  });
});
