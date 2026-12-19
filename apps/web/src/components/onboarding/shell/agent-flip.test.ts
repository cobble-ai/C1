import "../../../test/install-local-storage-mock";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOnboardingStore } from "../../../stores/onboarding-store";
import { handleProjectOpenedOnWelcomeRoute, isWelcomeRoute, shouldSkipForAgent } from "./agent-flip";
import { withAgentToolCall, withUserProjectCreation } from "./project-intent";
import { installOnboardingSync } from "./onboarding-sync";

function reset(patch: Partial<ReturnType<typeof useOnboardingStore.getState>> = {}) {
  useOnboardingStore.getState().reset();
  useOnboardingStore.setState({ status: "unseen", ...patch });
}

describe("handleProjectOpenedOnWelcomeRoute", () => {
  beforeEach(() => reset());

  it("labels an MCP tool call as the agent", async () => {
    await withAgentToolCall(async () => {
      expect(handleProjectOpenedOnWelcomeRoute("#/home")).toBe(true);
    });
    expect(useOnboardingStore.getState()).toMatchObject({ status: "skipped", skippedBy: "agent" });
  });

  it("does not label a user open (recent project, template, open-file) as the agent", () => {
    expect(handleProjectOpenedOnWelcomeRoute("#/home")).toBe(false);
    expect(handleProjectOpenedOnWelcomeRoute("#/home?x=1")).toBe(false);
    expect(useOnboardingStore.getState().status).toBe("unseen");
  });

  it("does not label user-started creation as the agent even during an MCP call", async () => {
    await withAgentToolCall(() =>
      withUserProjectCreation(async () => {
        expect(handleProjectOpenedOnWelcomeRoute("#/home")).toBe(false);
      }),
    );
    expect(useOnboardingStore.getState().status).toBe("unseen");
  });

  it("does nothing once onboarding is already done", async () => {
    reset({ status: "done" });
    await withAgentToolCall(async () => {
      expect(handleProjectOpenedOnWelcomeRoute("#/home")).toBe(false);
    });
    expect(useOnboardingStore.getState().status).toBe("done");
  });
});

describe("agent flip matrix", () => {
  const home = "#/home";
  it.each([
    ["unseen", true],
    ["in-progress", true],
    ["done", false],
    ["skipped", false],
  ] as const)("status %s -> flip %s", (status, expected) => {
    expect(shouldSkipForAgent({ status }, home, false, true)).toBe(expected);
  });

  it("never fires for a user-started project", () => {
    expect(shouldSkipForAgent({ status: "unseen" }, home, true, true)).toBe(false);
  });

  it("never fires without an MCP tool call in flight (recent, template, open-file)", () => {
    expect(shouldSkipForAgent({ status: "unseen" }, home, false, false)).toBe(false);
  });

  it("never fires off the home routes", () => {
    expect(shouldSkipForAgent({ status: "unseen" }, "#/editor", false, true)).toBe(false);
    expect(isWelcomeRoute("#/home?x=1")).toBe(true);
    expect(isWelcomeRoute("")).toBe(true);
    expect(isWelcomeRoute("#/editor")).toBe(false);
  });
});

describe("installOnboardingSync mirror seeding", () => {
  beforeEach(() => reset());

  it("writes the mirror once when status is derived (done) and no mirror exists", async () => {
    reset({ status: "done" });
    const set = vi.fn().mockResolvedValue(undefined);
    const get = vi.fn().mockResolvedValue(null);
    Object.defineProperty(window, "openreel", { value: { onboarding: { get, set } }, configurable: true });
    const stop = installOnboardingSync();
    await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    expect(set.mock.calls[0][0]).toMatchObject({ status: "done" });
    stop();
    Reflect.deleteProperty(window, "openreel");
  });

  it("does not write when the profile is unseen", async () => {
    const set = vi.fn().mockResolvedValue(undefined);
    const get = vi.fn().mockResolvedValue(null);
    Object.defineProperty(window, "openreel", { value: { onboarding: { get, set } }, configurable: true });
    const stop = installOnboardingSync();
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    await Promise.resolve();
    expect(set).not.toHaveBeenCalled();
    stop();
    Reflect.deleteProperty(window, "openreel");
  });
});
