import { describe, expect, it } from "vitest";
import { findInstagramLinks, parseInstagramLink } from "./ig-links";

describe("parseInstagramLink", () => {
  const reels: [string, string][] = [
    ["https://www.instagram.com/reel/Dg9JAcch-b6/", "Dg9JAcch-b6"],
    ["https://www.instagram.com/reel/Dg9JAcch-b6/?igsh=MTc4MmM1YmI2Ng==", "Dg9JAcch-b6"],
    ["https://instagram.com/reels/Dg9JAcch-b6", "Dg9JAcch-b6"],
    ["instagram.com/p/Df147tCiAyB/?utm_source=ig_web_copy_link", "Df147tCiAyB"],
    ["http://m.instagram.com/tv/Df147tCiAyB#comments", "Df147tCiAyB"],
    ["https://www.instagram.com/natgeo/reel/Dg9JAcch-b6/", "Dg9JAcch-b6"],
    ["https://www.instagram.com/natgeo/p/Dg9JAcch-b6/", "Dg9JAcch-b6"],
    ["https://instagr.am/p/Dg9JAcch-b6/", "Dg9JAcch-b6"],
    ["  https://www.instagram.com/reel/Dg9JAcch-b6/).", "Dg9JAcch-b6"],
  ];
  it.each(reels)("reads %s as a reel", (input, code) => {
    expect(parseInstagramLink(input)).toEqual({ kind: "reel", code, url: `https://www.instagram.com/reel/${code}/` });
  });

  const profiles: [string, string][] = [
    ["https://www.instagram.com/natgeo/", "natgeo"],
    ["https://www.instagram.com/natgeo?igsh=abc", "natgeo"],
    ["instagram.com/nat.geo_2", "nat.geo_2"],
    ["@natgeo", "natgeo"],
    ["https://m.instagram.com/instagram/reels/", "instagram"],
  ];
  it.each(profiles)("reads %s as a profile", (input, handle) => {
    expect(parseInstagramLink(input)).toEqual({ kind: "profile", handle, url: `https://www.instagram.com/${handle}/` });
  });

  it.each([
    "https://www.instagram.com/explore/",
    "https://www.instagram.com/accounts/login/",
    "https://www.instagram.com/stories/natgeo/123/",
    "https://example.com/natgeo",
    "https://www.instagram.com.evil.test/natgeo",
    "https://www.instagram.com/reel/",
    "@.bad",
    "hello",
    "",
  ])("refuses %s", (input) => {
    expect(parseInstagramLink(input)).toBeNull();
  });

  it("finds links inside a chat message, once each", () => {
    const found = findInstagramLinks("look at https://www.instagram.com/natgeo/ and this one instagram.com/reel/Dg9JAcch-b6 (and again https://www.instagram.com/reel/Dg9JAcch-b6/)");
    expect(found.map((link) => (link.kind === "reel" ? link.code : link.handle))).toEqual(["natgeo", "Dg9JAcch-b6"]);
  });
});
