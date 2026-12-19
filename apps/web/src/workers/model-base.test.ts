import { describe, expect, it } from "vitest";
import { HUGGING_FACE_BASE, resolveModelBase } from "./model-base";

describe("resolveModelBase", () => {
  it("uses the configured address, with one trailing slash", () => {
    expect(resolveModelBase("https://models.example.com/models", false)).toBe("https://models.example.com/models/");
    expect(resolveModelBase(" https://pub-abc.r2.dev/models/ ", false)).toBe("https://pub-abc.r2.dev/models/");
  });
  it("allows plain http only for a local stand-in", () => {
    expect(resolveModelBase("http://127.0.0.1:48555/models/", false)).toBe("http://127.0.0.1:48555/models/");
    expect(resolveModelBase("http://models.example.com/", false)).toBe("");
  });
  it("is empty on a web build with nothing set, and Hugging Face in dev and desktop", () => {
    expect(resolveModelBase(undefined, false)).toBe("");
    expect(resolveModelBase("", false)).toBe("");
    expect(resolveModelBase(undefined, true)).toBe(HUGGING_FACE_BASE);
  });
  it("refuses something that is not an address", () => {
    expect(resolveModelBase("not a url", true)).toBe("");
  });
});
