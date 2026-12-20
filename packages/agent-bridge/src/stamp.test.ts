import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BRIDGE_PACKAGE_VERSION, bridgeStamp, stampOf } from "./stamp";
import { bridgeTools } from "./tools";

describe("bridge stamp", () => {
  it("is the same for the same tools, in any order", () => {
    expect(stampOf(["plan_read", "plan_set", "read_profile"])).toBe(stampOf(["read_profile", "plan_set", "plan_read"]));
    expect(bridgeStamp()).toBe(stampOf([...bridgeTools].reverse().map((tool) => tool.name)));
  });

  it("changes when a tool is added, removed or renamed, or the version changes", () => {
    const names = bridgeTools.map((tool) => tool.name);
    const now = stampOf(names);
    expect(stampOf([...names, "offer_angles_new"])).not.toBe(now);
    expect(stampOf(names.slice(1))).not.toBe(now);
    expect(stampOf([...names.slice(1), `${names[0]}_x`])).not.toBe(now);
    expect(stampOf(names, "9.9.9")).not.toBe(now);
  });

  it("carries the package version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(BRIDGE_PACKAGE_VERSION).toBe(pkg.version);
    expect(bridgeStamp().startsWith(`${pkg.version}+`)).toBe(true);
  });
});
