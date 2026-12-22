import { beforeEach, describe, expect, it } from "vitest";
import { dayKey, isPosted, postedMarks, togglePosted } from "./posted";

beforeEach(() => localStorage.clear());

describe("I posted it", () => {
  it("is a local calendar day", () => {
    expect(dayKey(new Date(2026, 11, 3, 23, 59))).toBe("2026-12-03");
  });

  it("ticks, and ticking again unticks", () => {
    expect(isPosted("a", "2026-12-21")).toBe(false);
    expect(togglePosted("a", "2026-12-21", 1000)).toBe(true);
    expect(isPosted("a", "2026-12-21")).toBe(true);
    expect(postedMarks()).toEqual([{ projectId: "a", day: "2026-12-21", at: 1000 }]);
    expect(togglePosted("a", "2026-12-21", 2000)).toBe(false);
    expect(isPosted("a", "2026-12-21")).toBe(false);
    expect(postedMarks()).toEqual([]);
  });

  it("is per project and per day", () => {
    togglePosted("a", "2026-12-21");
    togglePosted("b", "2026-12-22");
    expect(isPosted("a", "2026-12-22")).toBe(false);
    expect(isPosted("b", "2026-12-21")).toBe(false);
    expect(JSON.parse(localStorage.getItem("cobble-posted") ?? "[]")).toHaveLength(2);
  });

  it("ignores a broken store", () => {
    localStorage.setItem("cobble-posted", "{nope");
    expect(postedMarks()).toEqual([]);
    localStorage.setItem("cobble-posted", JSON.stringify([{ projectId: "a" }, { projectId: "b", day: "2026-12-21", at: 1 }]));
    expect(postedMarks()).toEqual([{ projectId: "b", day: "2026-12-21", at: 1 }]);
  });
});
