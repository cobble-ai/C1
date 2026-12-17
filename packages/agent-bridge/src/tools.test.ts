import { describe, expect, it } from "vitest";
import { bridgeTools } from "./tools";

const tool = (name: string) => bridgeTools.find((item) => item.name === name)!;

describe("tools the inspector controls also reach", () => {
  it("edit_fades takes a clip and fade lengths in seconds", () => {
    const schema = tool("edit_fades").inputSchema;
    expect(schema.safeParse({ clipId: "c1", fadeIn: 0.5, fadeOut: 1 }).success).toBe(true);
    expect(schema.safeParse({ clipId: "c1", fadeIn: -1 }).success).toBe(false);
    expect(schema.safeParse({ fadeIn: 1 }).success).toBe(false);
    expect(tool("edit_fades").readOnly).toBe(false);
  });

  it("edit_captions takes a position of top, center or bottom", () => {
    const schema = tool("edit_captions").inputSchema;
    expect(schema.safeParse({ position: "top" }).success).toBe(true);
    expect(schema.safeParse({ position: "left" }).success).toBe(false);
  });

  it("has a tool for every inspector control: trim, speed, volume, fades, captions, motion graphic parameters, version differences", () => {
    for (const name of ["edit_trim", "edit_speed", "edit_volume", "edit_fades", "edit_captions", "edit_code_overlay", "remove_code_overlay", "diff_versions", "play_range", "read_frames"]) {
      expect(tool(name), name).toBeDefined();
    }
  });
});
