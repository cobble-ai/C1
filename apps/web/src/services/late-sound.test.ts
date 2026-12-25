import { describe, expect, it } from "vitest";
import { soundFix } from "./late-sound";

describe("clips whose sound is out of step inside the file (prompt 29, real clips)", () => {
  it("an ordinary clip needs nothing, nor does sound that starts a few frames late", () => {
    expect(soundFix({ start: 0, duration: 12.5 }, { start: 0, duration: 12.45 })).toBeNull();
    expect(soundFix({ start: 0, duration: 27.4 }, { start: 0.12, duration: 27.3 })).toBeNull();
  });

  it("sound as long as the picture that starts after it: it starts with it", () => {
    expect(soundFix({ start: 0, duration: 20 }, { start: 31.5, duration: 20.1 })).toEqual({ soundShift: 31.5, pictureStretch: 1 });
  });

  it.each([
    [16.798, 50.664, 18.325],
    [17.672, 20.31, 19.221],
    [17.91, 18.368, 19.52],
    [49.78, 13.708, 54.187],
    [187.798, 33.824, 204.437],
  ])("a %s s picture written too fast for its sound is stretched to it", (picture, start, sound) => {
    const fix = soundFix({ start: 0, duration: picture }, { start, duration: sound });
    expect(fix?.pictureStretch).toBeCloseTo(1.0884, 3);
    expect(fix?.soundShift).toBeCloseTo(start + 0.45, 6);
  });

  it("a voice-over that comes in late over a long picture is what the person made: left alone", () => {
    expect(soundFix({ start: 0, duration: 60 }, { start: 10, duration: 30 })).toBeNull();
  });
});
