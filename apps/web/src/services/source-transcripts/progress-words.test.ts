import { describe, expect, it } from "vitest";
import {
  aboutTime,
  modelMessage,
  NO_SOUND,
  PlainError,
  plainTranscribeError,
  RateMeter,
  readingSoundMessage,
  transcribingMessage,
} from "./progress-words";

describe("RateMeter", () => {
  it("gives no estimate until it has measured for a moment", () => {
    const meter = new RateMeter();
    meter.add(0, 0);
    expect(meter.remaining(1)).toBeNull();
    meter.add(0.05, 1_000);
    expect(meter.remaining(1)).toBeNull();
  });

  it("estimates the time left from the measured rate", () => {
    const meter = new RateMeter();
    meter.add(0, 0);
    meter.add(0.2, 2_000);
    meter.add(0.4, 4_000);
    // 0.1 a second, 0.6 to go.
    expect(meter.remaining(1)).toBeCloseTo(6, 5);
  });

  it("follows the recent rate, not the start", () => {
    const meter = new RateMeter(4_000, 1_000);
    meter.add(0, 0);
    meter.add(0.01, 10_000); // slow start (a model loading)
    meter.add(0.11, 12_000);
    meter.add(0.21, 14_000);
    // Only the last few seconds count: 0.05 a second.
    expect(meter.rate()).toBeCloseTo(0.05, 5);
  });

  it("measures bytes as well as fractions", () => {
    const meter = new RateMeter();
    meter.add(100e6, 0);
    meter.add(120e6, 2_000);
    expect(meter.remaining(547e6)).toBeCloseTo(42.7, 1);
  });

  it("starts again when the value goes back", () => {
    const meter = new RateMeter();
    meter.add(0.5, 0);
    meter.add(0.9, 2_000);
    meter.add(0.1, 3_000);
    expect(meter.rate()).toBeNull();
  });
});

describe("wording", () => {
  it("says times the way a person would", () => {
    expect(aboutTime(3.4)).toBe("about 3 s");
    expect(aboutTime(23)).toBe("about 25 s");
    expect(aboutTime(0.2)).toBe("about 1 s");
    expect(aboutTime(150)).toBe("about 3 min");
    expect(aboutTime(4_200)).toBe("about 1 h 10 min");
  });

  it("writes progress lines with a time estimate", () => {
    expect(transcribingMessage("interview.mov", 0.4, 24)).toBe("Transcribing interview.mov: 40%, about 25 s left");
    expect(transcribingMessage("interview.mov", 0.05, null)).toBe("Transcribing interview.mov: 5%");
    expect(readingSoundMessage("a.mp4", 0.3)).toBe("Reading the sound of a.mp4: 30%");
    expect(modelMessage(210e6, 547e6, 20)).toBe("Getting the speech model ready: 210 of 547 MB, about 20 s");
    expect(modelMessage(0, 0, null)).toBe("Getting the speech model ready…");
  });
});

describe("plainTranscribeError", () => {
  const plain = (error: unknown) => plainTranscribeError(error);

  it("says a clip with no sound has nothing to transcribe", () => {
    expect(plain(Object.assign(new Error("x"), { code: "no-audio" }))).toBe(NO_SOUND);
    expect(plain(new Error("Stream map '0:a:0' matches no streams."))).toBe(NO_SOUND);
    expect(plain(new Error("The selected clip has no decodable audio."))).toBe(NO_SOUND);
  });

  it("turns memory, network, storage and decode failures into a next step", () => {
    expect(plain(new RangeError("Array buffer allocation failed"))).toMatch(/too long to transcribe in the browser.*pnpm cobble/);
    expect(plain(new TypeError("Failed to fetch"))).toMatch(/could not be downloaded\. Check your internet connection/);
    expect(plain(new DOMException("quota", "QuotaExceededError"))).toMatch(/not enough storage space/);
    expect(plain(new Error("EncodingError: Unable to decode audio data"))).toMatch(/could not be read\. Try converting it/);
  });

  it("never shows a stack trace, a code or a library's message", () => {
    const words = plain(new Error("at Object.<anonymous> (worker.js:12:4) ORT_RUNTIME_EXCEPTION 0x80004005"));
    expect(words).toBe("Transcription stopped before it finished. Try again.");
    expect(plain(undefined)).toBe("Transcription stopped before it finished. Try again.");
    for (const text of [words, plain(new RangeError("x")), plain(new TypeError("Failed to fetch"))]) {
      expect(text).not.toMatch(/\bat \w|0x|ERR_|Error:|\.js/);
    }
  });

  it("keeps words that were written for the person", () => {
    expect(plain(new PlainError("This footage is offline. Relink it, then try again."))).toBe("This footage is offline. Relink it, then try again.");
  });
});
