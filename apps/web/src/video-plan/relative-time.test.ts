import { describe, expect, it } from "vitest";
import { relativeTime } from "./relative-time";

describe("when a message was sent (prompt 24)", () => {
  const now = new Date(2026, 11, 23, 21, 0).getTime();
  it("says it the way a chat does", () => {
    expect(relativeTime(now - 20_000, now)).toBe("just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(relativeTime(now - 60 * 60_000, now)).toBe("1 hour ago");
    expect(relativeTime(now - 9 * 60 * 60_000, now)).toBe("9 hours ago");
    expect(relativeTime(now - 26 * 60 * 60_000, now)).toBe("1 day ago");
    expect(relativeTime(now - 2 * 24 * 60 * 60_000, now)).toBe("2 days ago");
    expect(relativeTime(now - 30 * 24 * 60 * 60_000, now)).toMatch(/23|Nov/);
    // A clock a little ahead never says "in the future".
    expect(relativeTime(now + 5_000, now)).toBe("just now");
  });
});
