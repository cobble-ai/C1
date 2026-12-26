import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useSteadyPreviewScale } from "./use-memory-policy";

describe("the preview's scale while it plays", () => {
  const run = (steps: Array<[number, boolean]>) => {
    const { result, rerender } = renderHook(({ scale, playing }) => useSteadyPreviewScale(scale, playing), { initialProps: { scale: steps[0][0], playing: steps[0][1] } });
    return [result.current, ...steps.slice(1).map(([scale, playing]) => { rerender({ scale, playing }); return result.current; })];
  };
  it("gets smaller at once and doesn't grow again until it stops", () => {
    expect(run([[1, false], [1, true], [0.75, true], [1, true], [0.5, true], [0.75, true], [1, false], [1, true]])).toEqual([1, 1, 0.75, 0.75, 0.5, 0.5, 1, 1]);
  });
  it("follows memory while nothing plays", () => {
    expect(run([[1, false], [0.5, false], [1, false]])).toEqual([1, 0.5, 1]);
  });
});
