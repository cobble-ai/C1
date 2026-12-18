import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSourceMonitorStore } from "../../stores/source-monitor-store";

vi.mock("../source-monitor-commands", () => ({
  openInSourceMonitor: (mediaId: string) => {
    useSourceMonitorStore.setState({ tab: "source", mediaId });
    return { success: true };
  },
}));

const { playTake, stopTake } = await import("./play-take");
const take = { id: "t", mediaId: "m", start: 1, end: 2 } as Parameters<typeof playTake>[0];

describe("a hover preview of a clip", () => {
  beforeEach(() => {
    useSourceMonitorStore.setState({ tab: "program", mediaId: null });
    vi.spyOn(useSourceMonitorStore.getState(), "playRange").mockImplementation(() => undefined);
  });

  it("plays in the Source monitor, then gives the viewer back to the program", () => {
    expect(playTake(take).success).toBe(true);
    expect(useSourceMonitorStore.getState().tab).toBe("source");
    playTake(take);
    stopTake();
    expect(useSourceMonitorStore.getState().tab).toBe("program");
  });

  it("leaves the Source monitor open when it was open already", () => {
    useSourceMonitorStore.setState({ tab: "source" });
    playTake(take);
    stopTake();
    expect(useSourceMonitorStore.getState().tab).toBe("source");
  });
});
