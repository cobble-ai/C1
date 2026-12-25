import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The bridge goes away in the middle of a request: nothing may wait for ever. */
const bridge = vi.hoisted(() => ({ now: { status: "paired", outdated: false, checked: true, token: "a" } as Record<string, unknown>, open: true, hosted: false, listeners: new Set<() => void>() }));
const setBridge = (next: Record<string, unknown>) => { bridge.now = { ...bridge.now, ...next }; for (const fn of [...bridge.listeners]) fn(); };
vi.mock("./client", () => ({
  onCompanionControl: () => () => undefined,
  sendToCompanion: () => bridge.open,
  getBridgeSnapshot: () => bridge.now,
  subscribeBridge: (fn: () => void) => { bridge.listeners.add(fn); return () => bridge.listeners.delete(fn); },
}));
vi.mock("../services/hosted", async (load) => ({ ...(await load<object>()), hostedEditor: () => bridge.hosted }));

const { installAgentPanel, usePanel } = await import("./agent-panel");
const { onBridgeGone, DROP_GRACE_MS } = await import("./bridge-gone");
const { claudeProblem } = await import("../services/plain-errors");
installAgentPanel();

const ask = () => { expect(usePanel.getState().send("cut the pauses")).toBe(true); return usePanel.getState().cards.at(-1)!.id; };
const card = (id: string) => usePanel.getState().cards.find((item) => item.id === id)!;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(bridge, { open: true, hosted: false });
  setBridge({ status: "paired", outdated: false });
  usePanel.setState({ mode: "agent", cards: [], history: [], restart: "idle" as never, cli: { type: "agent-cli", state: "ready", kind: "claude", name: "Claude Code" } });
});
afterEach(() => { vi.useRealTimers(); });

describe("the bridge goes away", () => {
  it("ends the request that was running, and says it was the connection", () => {
    const id = ask();
    setBridge({ status: "connecting" });
    vi.advanceTimersByTime(DROP_GRACE_MS + 10);
    expect(card(id).state).toBe("failed");
    expect(claudeProblem(card(id).result).kind).toBe("connection-lost");
  });

  it("does not end it for a blip that comes straight back", () => {
    const id = ask();
    setBridge({ status: "connecting" });
    vi.advanceTimersByTime(500);
    setBridge({ status: "paired" });
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    expect(["starting", "running"]).toContain(card(id).state);
  });

  it("Stop works with nothing there to answer it", () => {
    const id = ask();
    bridge.open = false;
    usePanel.getState().stop(id);
    expect(["starting", "running"]).not.toContain(card(id).state);
  });

  it("stops telling whoever stopped listening", () => {
    const gone = vi.fn();
    const off = onBridgeGone(gone);
    setBridge({ status: "connecting" });
    off();
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    expect(gone).not.toHaveBeenCalled();
  });
});

describe("Restart", () => {
  it("shows the steps by hand at once on the hosted editor", () => {
    bridge.hosted = true;
    usePanel.getState().restartBridge();
    expect(usePanel.getState().restart).toBe("manual");
  });

  it("shows them too when the bridge stopped and never came back", () => {
    setBridge({ outdated: true });
    usePanel.getState().restartBridge();
    expect(usePanel.getState().restart).toBe("asked");
    setBridge({ status: "connecting" });
    vi.advanceTimersByTime(21_000);
    expect(usePanel.getState().restart).toBe("manual");
  });
});
