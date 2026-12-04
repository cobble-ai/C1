import { describe, expect, it } from "vitest";
import { fitArgs } from "../src/main/sidecar/ffmpeg-compat";

describe("fitting export arguments to the installed ffmpeg", () => {
  it("drops only an input thread queue, and only when the binary refuses it", () => {
    const args = ["-y", "-f", "rawvideo", "-thread_queue_size", "64", "-i", "pipe:0", "-c:v", "libx264", "out.mp4"];
    // `false` exits 1, so it counts as a binary that refuses the input option.
    expect(fitArgs("false", args)).toEqual(["-y", "-f", "rawvideo", "-i", "pipe:0", "-c:v", "libx264", "out.mp4"]);
    // `true` exits 0, so it counts as an older ffmpeg that takes it.
    expect(fitArgs("true", args)).toEqual(args);
    const output = ["-i", "in.mp4", "-thread_queue_size", "64", "out.mp4"];
    expect(fitArgs("false", output)).toEqual(output);
  });
});
