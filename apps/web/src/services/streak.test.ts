import { describe, expect, it } from "vitest";
import { gridTotals, streakGrid, weekStart, weekStreak } from "./streak";
import { dayKey } from "./posted";

/** Local time, so the tests mean the same in any time zone. 2026-12-23 is a Wednesday. */
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 23, 10);

describe("weeks", () => {
  it("start on Monday, and Sunday belongs to the week before", () => {
    expect(dayKey(weekStart(at(2026, 12, 23)))).toBe("2026-12-21");
    expect(dayKey(weekStart(at(2026, 12, 21, 0)))).toBe("2026-12-21");
    expect(dayKey(weekStart(at(2026, 12, 20, 23)))).toBe("2026-12-14");
    // Across a month and a year.
    expect(dayKey(weekStart(at(2027, 1, 2)))).toBe("2026-12-28");
  });
});

describe("the streak in weeks", () => {
  it("is 0 with no exports", () => {
    expect(weekStreak([], NOW)).toBe(0);
  });

  it("counts consecutive weeks ending this week", () => {
    expect(weekStreak([at(2026, 12, 22), at(2026, 12, 15), at(2026, 12, 8)], NOW)).toBe(3);
  });

  it("counts a week once however many videos it had", () => {
    expect(weekStreak([at(2026, 12, 21), at(2026, 12, 22), at(2026, 12, 23, 9)], NOW)).toBe(1);
  });

  it("still counts when this week has none yet but last week had one", () => {
    expect(weekStreak([at(2026, 12, 18), at(2026, 12, 9)], NOW)).toBe(2);
  });

  it("is lost when neither this week nor last week had one", () => {
    expect(weekStreak([at(2026, 12, 13), at(2026, 12, 6)], NOW)).toBe(0);
  });

  it("stops at a gap", () => {
    // This week, last week, (gap the week of 7 Dec), then the week of 30 Nov.
    expect(weekStreak([at(2026, 12, 23, 8), at(2026, 12, 14), at(2026, 12, 1)], NOW)).toBe(2);
  });

  it("joins Sunday night to Monday morning as two weeks in a row", () => {
    expect(weekStreak([at(2026, 12, 20, 23), at(2026, 12, 21, 0)], NOW)).toBe(2);
  });

  it("runs across the new year", () => {
    expect(weekStreak([at(2027, 1, 4), at(2026, 12, 30), at(2026, 12, 22)], at(2027, 1, 5))).toBe(3);
  });

  it("ignores exports after now", () => {
    expect(weekStreak([at(2026, 12, 30)], NOW)).toBe(0);
  });
});

describe("the grid", () => {
  it("has 16 weeks of 7 days, Monday first, ending this week", () => {
    const grid = streakGrid([], [], NOW);
    expect(grid).toHaveLength(16);
    expect(grid.every((week) => week.length === 7)).toBe(true);
    expect(grid[15][0].day).toBe("2026-12-21");
    expect(grid[15][2].day).toBe("2026-12-23");
    expect(grid[15][2].future).toBe(false);
    expect(grid[15][3].future).toBe(true);
    expect(grid[0][0].day).toBe("2026-09-07");
  });

  it("counts different videos a day, once each, and marks posted days", () => {
    const grid = streakGrid(
      [{ projectId: "a", at: at(2026, 12, 21, 9) }, { projectId: "a", at: at(2026, 12, 21, 15) }, { projectId: "b", at: at(2026, 12, 21, 18) }, { projectId: "c", at: at(2026, 12, 15) }],
      [{ projectId: "c", day: "2026-12-15", at: at(2026, 12, 15) }],
      NOW,
    );
    expect(grid[15][0]).toMatchObject({ day: "2026-12-21", videos: 2, posted: false });
    expect(grid[14][1]).toMatchObject({ day: "2026-12-15", videos: 1, posted: true });
    expect(gridTotals(grid)).toEqual({ videos: 3, days: 2, posted: 1 });
  });

  it("leaves out exports older than the grid", () => {
    expect(gridTotals(streakGrid([{ projectId: "a", at: at(2026, 1, 5) }], [], NOW)).videos).toBe(0);
  });
});
