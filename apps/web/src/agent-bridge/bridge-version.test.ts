import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bridgeTools } from "../../../../packages/agent-bridge/src/tools";
import { bridgeStamp, stampOf } from "../../../../packages/agent-bridge/src/stamp";
import { PLAN_TOOLS } from "./plan-tools";
import { bridgeOutdated } from "./client";

const allowed = new Set(bridgeTools.map((tool) => tool.name));

describe("the bridge allows every tool the Script screen calls", () => {
  it("has every plan tool the editor handles", () => {
    const missing = [...PLAN_TOOLS].filter((name) => !allowed.has(name));
    expect(missing).toEqual([]);
  });

  it("has every tool the Script screen's instructions name", () => {
    // Read from the instructions themselves, so a tool named there later is checked too.
    const source = readFileSync(resolve(process.cwd(), "src/video-plan/script-context.ts"), "utf8");
    const named = [...new Set(source.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])];
    expect(named).toEqual(expect.arrayContaining(["read_profile", "read_style", "list_inspiration", "read_trial_results", "read_past_videos", "ask_tiny_question"]));
    expect(named.filter((name) => !allowed.has(name))).toEqual([]);
  });
});

describe("bridge version", () => {
  it("the same tools give the same stamp, a changed list a different one", () => {
    const names = bridgeTools.map((tool) => tool.name);
    expect(stampOf([...names].reverse())).toBe(bridgeStamp());
    expect(stampOf([...names, "a_new_tool"])).not.toBe(bridgeStamp());
    expect(stampOf(names.slice(1))).not.toBe(bridgeStamp());
  });

  it("a bridge with this editor's stamp is current; another stamp or none is out of date", async () => {
    expect(await bridgeOutdated(bridgeStamp())).toBe(false);
    expect(await bridgeOutdated(stampOf(bridgeTools.slice(1).map((tool) => tool.name)))).toBe(true);
    expect(await bridgeOutdated(undefined)).toBe(true);
    expect(await bridgeOutdated("")).toBe(true);
  });
});
