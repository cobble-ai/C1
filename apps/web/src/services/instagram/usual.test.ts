import { describe, expect, it } from "vitest";
import { usualComparison, usualWords } from "./usual";

/** Prompt 20, part 4: a reel against the creator's usual, only with at least 6 other posts loaded. */
const post = (code: string, likes: number | null, views: number | null = null, postedAt = 100) => ({ code, likes, views, postedAt });

describe("the usual comparison", () => {
  it("needs at least 6 other posts", () => {
    const five = [1, 2, 3, 4, 5].map((n) => post(`p${n}`, 2400));
    expect(usualComparison({ code: "r", likes: 41000, views: null }, five)).toBeNull();
    expect(usualComparison({ code: "r", likes: 41000, views: null }, [...five, post("p6", 2400)])).not.toBeNull();
  });

  it("uses likes logged out, and says it in words with the average", () => {
    const posts = Array.from({ length: 12 }, (_, i) => post(`p${i}`, 2400, null, i));
    const usual = usualComparison({ code: "r", likes: 41000, views: null }, [...posts, post("r", 41000)]);
    expect(usual).toMatchObject({ metric: "likes", count: 12, average: 2400 });
    expect(usualWords(usual!)).toBe("17× their usual likes (their last 12 average 2.4K)");
  });

  it("uses views when both have them, the newest 12 only", () => {
    const posts = Array.from({ length: 20 }, (_, i) => post(`p${i}`, 10, i < 8 ? 1000 : 100, i));
    const usual = usualComparison({ code: "r", likes: 10, views: 1000 }, posts);
    expect(usual?.metric).toBe("views");
    expect(usual?.count).toBe(12);
    expect(usual?.average).toBe(100);
    expect(usualWords(usual!)).toMatch(/^10× their usual views/);
  });

  it("says below or about the usual too", () => {
    const posts = Array.from({ length: 6 }, (_, i) => post(`p${i}`, 1000));
    expect(usualWords(usualComparison({ code: "r", likes: 500, views: null }, posts)!)).toBe("50% of their usual likes (their last 6 average 1K)");
    expect(usualWords(usualComparison({ code: "r", likes: 1100, views: null }, posts)!)).toBe("about their usual likes (their last 6 average 1K)");
  });
});
