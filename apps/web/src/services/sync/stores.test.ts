import { afterEach, describe, expect, it } from "vitest";
import { appStores } from "./stores";
import { useStyleStore } from "../../stores/style-store";
import { useTrialStore } from "../../stores/trial-store";
import { useInspirationStore } from "../../stores/inspiration-store";

afterEach(() => {
  useStyleStore.setState({ styles: [], activeId: null });
  useTrialStore.setState({ sets: [] });
  useInspirationStore.setState({ items: [] });
});

describe("the synced stores", () => {
  it("reads only styles, trial sets and inspiration items", () => {
    const style = useStyleStore.getState().create("Punchy");
    const link = useInspirationStore.getState().addLink("https://example.com/reel");
    const read = appStores.read();
    expect(read.style.map((s) => s.id)).toEqual([style.id]);
    expect(read.inspiration).toHaveLength(1);
    expect("item" in link && read.inspiration[0].url).toBe("https://example.com/reel");
    expect(Object.keys(read).sort()).toEqual(["inspiration", "style", "trial"]);
  });

  it("applies records from the server, replacing in place, adding and removing", () => {
    const style = useStyleStore.getState().create("Mine");
    let calls = 0;
    const stop = appStores.subscribe(() => (calls += 1));
    appStores.apply([
      { kind: "style", id: style.id, data: { ...style, name: "Renamed elsewhere" } },
      { kind: "trial", id: "trial-1", data: { id: "trial-1", projectId: "p", name: "Hooks", factors: [], cells: [], results: {}, createdAt: 1 } },
    ]);
    expect(useStyleStore.getState().styles[0].name).toBe("Renamed elsewhere");
    expect(useTrialStore.getState().sets.map((s) => s.name)).toEqual(["Hooks"]);
    expect(calls).toBe(2);

    appStores.apply([{ kind: "style", id: style.id, data: null }]);
    expect(useStyleStore.getState().styles).toEqual([]);
    // The removed style was the active one; nothing is active now.
    expect(useStyleStore.getState().activeId).toBeNull();
    stop();
  });

  it("does not wake on changes outside the synced lists", () => {
    let calls = 0;
    const stop = appStores.subscribe(() => (calls += 1));
    useStyleStore.getState().setBaseline("p:v", { at: 1, styleId: null, measure: {} as never });
    expect(calls).toBe(0);
    stop();
  });
});
