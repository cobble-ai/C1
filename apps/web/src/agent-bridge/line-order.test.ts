import { describe, expect, it } from "vitest";
import { orderKept } from "./line-order";

describe("line order", () => {
  it("allows a cut that removes a line and refuses a swap", () => {
    expect(orderKept(["a", "b", "c"], ["a", "c"])).toBe(true);
    expect(orderKept(["a", "b", "c"], ["a", "x", "c"])).toBe(true);
    expect(orderKept(["a", "b", "c"], ["c", "a"])).toBe(false);
  });
});
