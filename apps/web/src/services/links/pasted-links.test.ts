import { describe, expect, it } from "vitest";
import { carded, findPastedLinks } from "./pasted-links";

/** Prompt 20, part 3: links recognised as they are pasted. */
describe("pasted links", () => {
  it("knows a profile, a reel and a post, with tracking parameters stripped", () => {
    expect(findPastedLinks("https://www.instagram.com/natgeo/?igsh=abc123")).toEqual([{ kind: "ig-profile", handle: "natgeo", url: "https://www.instagram.com/natgeo/" }]);
    expect(findPastedLinks("look https://www.instagram.com/reel/Dg9JAcch-b6/?utm_source=ig_web_copy_link")).toEqual([{ kind: "ig-reel", code: "Dg9JAcch-b6", url: "https://www.instagram.com/reel/Dg9JAcch-b6/" }]);
    expect(findPastedLinks("instagram.com/p/C1a2B3c4D5e/")[0]).toMatchObject({ kind: "ig-reel", code: "C1a2B3c4D5e" });
  });

  it("knows TikTok videos and YouTube Shorts", () => {
    expect(findPastedLinks("https://www.tiktok.com/@someone/video/7234567890123456789?is_from_webapp=1")[0].kind).toBe("tiktok");
    expect(findPastedLinks("https://vm.tiktok.com/ZMabcdEF/")[0].kind).toBe("tiktok");
    expect(findPastedLinks("https://youtube.com/shorts/aBcDeF12345?si=x")[0].kind).toBe("short");
    expect(findPastedLinks("https://www.youtube.com/watch?v=aBcDeF12345")[0].kind).toBe("other");
    expect(findPastedLinks("https://www.tiktok.com/@someone")[0].kind).toBe("other");
  });

  it("gives other links no card, and several links one card each, once", () => {
    const links = findPastedLinks("see https://example.com/post, https://www.instagram.com/natgeo/ and https://www.instagram.com/natgeo/?hl=en and https://www.instagram.com/reel/Dg9JAcch-b6/");
    expect(links.map((link) => link.kind)).toEqual(["other", "ig-profile", "ig-reel"]);
    expect(carded(links).map((link) => link.kind)).toEqual(["ig-profile", "ig-reel"]);
    expect(findPastedLinks("no links here")).toEqual([]);
  });
});
