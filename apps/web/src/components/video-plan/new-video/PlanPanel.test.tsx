import "../../../test/install-local-storage-mock";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyPlanState, makePlanLine, parsePlanText, type VideoPlan } from "@openreel/core";

const bridge = vi.hoisted(() => ({ status: "offline" as string, cli: undefined as string | undefined, snapshots: new Map<string, { status: string }>() }));
vi.mock("../../../agent-bridge/client", () => ({
  getBridgeSnapshot: () => bridge.snapshots.get(bridge.status) ?? bridge.snapshots.set(bridge.status, { status: bridge.status }).get(bridge.status)!,
  subscribeBridge: () => () => undefined,
}));
vi.mock("../../../agent-bridge/agent-panel", () => ({
  usePanel: (select: (s: unknown) => unknown) => select({ cli: bridge.cli ? { state: bridge.cli } : undefined, running: () => false }),
}));

import { PlanPanel, usePastedPlan, type PlanTab } from "./PlanPanel";

const PLAN = `COBBLE PLAN
HOOK | "One." | face-close
1 | "Two." | screen-only | the app
END | "Three." | face-close`;

function Harness({ existing, text = "" }: { existing?: ReturnType<typeof emptyPlanState>; text?: string }) {
  const [tab, setTab] = useState<PlanTab>(existing ? "script" : "paste");
  const [pasted, setPasted] = useState(text);
  const parsed = usePastedPlan(pasted);
  return <PlanPanel tab={tab} onTab={setTab} text={pasted} onText={setPasted} parsed={parsed} existing={existing} projectId="p1" onTidy={async () => true} tidied={false} />;
}

const withScript = (): ReturnType<typeof emptyPlanState> => {
  const plan: VideoPlan = { id: "x", version: 1, source: "written", updatedAt: 1, lines: [makePlanLine({ text: "Hello there.", role: "hook" }), makePlanLine({ text: "Bye now.", role: "end" })] };
  return emptyPlanState(plan);
};

beforeEach(() => {
  bridge.status = "offline";
  bridge.cli = undefined;
});
afterEach(() => cleanup());

describe("PlanPanel", () => {
  it("shows the parser's live result while typing, and what it was unsure of", () => {
    render(<Harness />);
    expect(screen.queryByTestId("nv-parse")).toBeNull();
    fireEvent.change(screen.getByTestId("nv-paste"), { target: { value: PLAN } });
    expect(screen.getByTestId("nv-parse")).toHaveTextContent("Found 3 lines, 3 shots, 2 layouts");
    expect(screen.queryByTestId("nv-unsure")).toBeNull();
    fireEvent.change(screen.getByTestId("nv-paste"), { target: { value: "just one line of words" } });
    expect(screen.getByTestId("nv-parse")).toHaveTextContent("Found 1 line, 0 shots, 1 layout");
    expect(screen.getByTestId("nv-unsure")).toBeInTheDocument();
  });

  it("is the same count the parser gives", () => {
    expect(parsePlanText(PLAN).counts).toEqual({ lines: 3, shots: 3, layouts: 2 });
  });

  it("offers Tidy with my agent only with an agent connected and ready", () => {
    const { rerender } = render(<Harness text={PLAN} />);
    expect(screen.queryByTestId("nv-tidy")).toBeNull();
    bridge.status = "paired";
    bridge.cli = "ready";
    rerender(<Harness text={PLAN} />);
    expect(screen.getByTestId("nv-tidy")).toBeEnabled();
    bridge.cli = "missing";
    rerender(<Harness text={PLAN} />);
    expect(screen.queryByTestId("nv-tidy")).toBeNull();
  });

  it("copies the instruction for Claude or ChatGPT", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<Harness />);
    fireEvent.click(screen.getByTestId("nv-use-with"));
    expect(await screen.findByTestId("nv-copied")).toBeInTheDocument();
    expect(writeText.mock.calls[0][0]).toContain("COBBLE PLAN");
  });

  it("shows My script only when the project has a script, and lists its lines", () => {
    const { unmount } = render(<Harness />);
    expect(screen.queryByTestId("nv-tab-script")).toBeNull();
    unmount();
    render(<Harness existing={withScript()} />);
    expect(screen.getByTestId("nv-tab-script")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("nv-script")).toHaveTextContent("Hello there.");
    expect(screen.getByTestId("nv-script-count")).toHaveTextContent("Lines in your script: 2");
    fireEvent.click(screen.getByTestId("nv-tab-none"));
    expect(screen.getByTestId("nv-none")).toHaveTextContent("You have a script, so it stays.");
  });

  it("says the script is replaced when a paste would replace it", () => {
    render(<Harness existing={withScript()} text={PLAN} />);
    fireEvent.click(screen.getByTestId("nv-tab-paste"));
    expect(screen.getByTestId("nv-replaces")).toBeInTheDocument();
  });

  it("No plan says Cobble drafts one from the clips", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("nv-tab-none"));
    expect(screen.getByTestId("nv-none")).toHaveTextContent("Cobble will draft a plan from your clips on the next screen.");
  });
});
