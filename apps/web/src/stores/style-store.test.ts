import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_STYLE } from "../services/style/style-profile";
import { activeStyle, baselineKey, findStyle, useStyleStore } from "./style-store";

beforeEach(() => {
  localStorage.clear();
  useStyleStore.setState({ styles: [], activeId: null, baselines: {} });
});

describe("saved styles", () => {
  it("makes the first style the one first cuts use, and keeps names apart", () => {
    const first = useStyleStore.getState().create("My style");
    const second = useStyleStore.getState().create("my style");
    expect(second.name).toBe("my style 2");
    expect(activeStyle()?.id).toBe(first.id);
    expect(findStyle(useStyleStore.getState().styles, "MY STYLE 2")?.id).toBe(second.id);
    expect(first.values).toEqual(DEFAULT_STYLE);
    expect(first.basis.wordsPerCaption).toBe("assumed");
  });
  it("checks a hand edit, says why it is refused, and marks the value as set by the person", () => {
    const style = useStyleStore.getState().create("A");
    expect(useStyleStore.getState().setValues(style.id, { wordsPerCaption: 20 })).toMatchObject({ error: expect.stringContaining("1 to 12") });
    expect(useStyleStore.getState().styles[0].values.wordsPerCaption).toBe(3);
    const done = useStyleStore.getState().setValues(style.id, { wordsPerCaption: 2, overlaysPerMinute: null });
    expect("style" in done && done.style.basis).toMatchObject({ wordsPerCaption: "edited", overlaysPerMinute: "not-detected" });
  });
  it("is saved in the browser's storage and read back", () => {
    useStyleStore.getState().create("Kept", { pauseSeconds: 0.3 });
    const saved = JSON.parse(localStorage.getItem("cobble-styles")!);
    expect(saved.state.styles[0]).toMatchObject({ name: "Kept", values: { pauseSeconds: 0.3 } });
    expect(saved.state.activeId).toBe(saved.state.styles[0].id);
  });
  it("moves the active style on when it is deleted, and keeps only the newest first-cut baselines", () => {
    const a = useStyleStore.getState().create("A");
    const b = useStyleStore.getState().create("B");
    useStyleStore.getState().remove(a.id);
    expect(activeStyle()?.id).toBe(b.id);
    useStyleStore.getState().remove(b.id);
    expect(activeStyle()).toBeUndefined();
    for (let n = 0; n < 50; n += 1) useStyleStore.getState().setBaseline(baselineKey("p", `v${n}`), { at: n, styleId: null, measure: { wordsPerCaption: 2, captionWeight: null, captionColor: null, captionEdge: null, captionSize: null, captionPosition: null, pauseSeconds: null, cutsPerMinute: 0, hook: null, seconds: 1 } });
    expect(Object.keys(useStyleStore.getState().baselines)).toHaveLength(40);
    expect(useStyleStore.getState().baselines[baselineKey("p", "v49")]).toBeDefined();
    expect(useStyleStore.getState().baselines[baselineKey("p", "v0")]).toBeUndefined();
  });
});
