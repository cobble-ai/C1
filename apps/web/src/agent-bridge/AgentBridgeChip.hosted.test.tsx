import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Prompt 22: on a hosted address the chip's Connect and the out-of-date line both open the one hosted setup. */
const state = vi.hoisted(() => ({ snapshot: { status: "offline", managed: false, agents: [], token: "ab".repeat(24), port: 47321, outdated: false } as Record<string, unknown> }));

vi.mock("./client", () => ({
  agentCommands: () => ({ claude: "claude mcp add --transport stdio --scope user cobble -- node x" }),
  MANAGED: false,
  copyConnectCommand: async () => true,
  getBridgeSnapshot: () => state.snapshot,
  rotateBridgeToken: () => undefined,
  startAgentBridge: () => () => undefined,
  subscribeBridge: () => () => undefined,
  onCompanionControl: () => () => undefined,
  sendToCompanion: () => true,
}));
vi.mock("../services/hosted", async (importOriginal) => ({ ...(await importOriginal<typeof import("../services/hosted")>()), hostedEditor: () => true }));

const { AgentBridgeChip } = await import("./AgentBridgeChip");
const { SHOW_SETUP } = await import("../services/first-run");

afterEach(cleanup);

function opened(): () => number {
  let count = 0;
  window.addEventListener(SHOW_SETUP, () => { count += 1; });
  return () => count;
}

describe("the chip on a hosted address", () => {
  it("Connect opens the hosted setup; no command, no token, no pnpm in the chip", () => {
    state.snapshot = { ...state.snapshot, status: "offline", outdated: false };
    const count = opened();
    const { container } = render(<AgentBridgeChip />);
    fireEvent.click(screen.getByTestId("agent-connect"));
    expect(count()).toBe(1);
    expect(container.textContent).not.toMatch(/pnpm|claude mcp add/);
    expect(container.innerHTML).not.toContain("ab".repeat(24));
    expect(screen.getByTestId("agent-connect").hasAttribute("data-tall")).toBe(true);
  });

  it("the out-of-date line's Restart opens the hosted setup too", () => {
    state.snapshot = { ...state.snapshot, status: "paired", outdated: true };
    const count = opened();
    const { container } = render(<AgentBridgeChip compact />);
    expect(screen.queryByTestId("agent-connect")).toBeNull();
    fireEvent.click(screen.getByTestId("agent-restart"));
    expect(count()).toBe(1);
    expect(container.textContent).not.toMatch(/pnpm/);
    expect(container.innerHTML).not.toContain("ab".repeat(24));
  });
});
