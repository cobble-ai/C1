import { beforeEach, describe, expect, it } from "vitest";
import { useSourceMonitorStore } from "./source-monitor-store";

const store = () => useSourceMonitorStore.getState();

describe("Source monitor range playback", () => {
  beforeEach(() => store().open("m1", "p1", 3));

  it("plays to a limit", () => {
    store().playRange(5);
    expect(store()).toMatchObject({ rate: 1, stopAt: 5 });
  });

  it.each([
    ["stop", () => store().stop()],
    ["play / pause", () => store().togglePlay()],
    ["shuttle", () => store().shuttle(1)],
    ["rate change", () => store().setRate(2)],
    ["another clip", () => store().open("m2", "p1")],
  ])("drops the limit on %s", (_name, change) => {
    store().playRange(5);
    change();
    expect(store().stopAt).toBeNull();
  });
});
