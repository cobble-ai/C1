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

describe("colour, looking, sound and export tools", () => {
  it("declares each tool with the params the brief names", () => {
    expect(tool("apply_color").inputSchema.safeParse({ clipIds: ["c"], temperature: 300, hueSaturation: [{ hue: 210, satScale: 0.65 }], shadowsTint: { hue: 210, amount: 0.3 }, reset: false }).success).toBe(true);
    expect(tool("apply_color").inputSchema.safeParse({ temperature: 300 }).success).toBe(false);
    expect(tool("copy_clip_settings").inputSchema.safeParse({ fromClipId: "a", toClipIds: ["b"], what: ["color", "speed"] }).success).toBe(true);
    expect(tool("copy_clip_settings").inputSchema.safeParse({ fromClipId: "a", toClipIds: ["b"], what: ["lut"] }).success).toBe(false);
    expect(tool("read_frames").inputSchema.safeParse({ times: [1], region: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } }).success).toBe(true);
    expect(tool("inspect_media").inputSchema.safeParse({ mediaId: "m", times: [1, 2] }).success).toBe(true);
    expect(tool("inspect_media").inputSchema.safeParse({ mediaId: "m", times: Array.from({ length: 9 }, (_, i) => i) }).success).toBe(false);
    expect(tool("match_loudness").inputSchema.safeParse({ clipIds: ["a"], targetLufs: -16 }).success).toBe(true);
    expect(tool("export_project").inputSchema.safeParse({ width: 1440, height: 1080, fps: 25, videoBitrateMbps: 20, audioBitrateKbps: 320, loudnessLufs: -14, peakDb: -1, dryRun: true }).success).toBe(true);
    expect(tool("export_project").inputSchema.safeParse({}).success).toBe(true);
  });
  it("marks the looking and listening tools read-only and the grading ones not", () => {
    for (const name of ["inspect_color", "inspect_media", "detect_beats", "detect_scenes", "read_frames"]) expect(tool(name).readOnly, name).toBe(true);
    for (const name of ["apply_color", "copy_clip_settings", "denoise_audio", "match_loudness", "apply_audio_effect"]) expect(tool(name).readOnly, name).toBe(false);
  });
});
