import { describe, expect, it } from "vitest";
import { classifyClip, clipSpeechShare, coveredSeconds, hasCameraInfo, looksLikeUiFrame } from "./plan-clip-kind";

const words = (spans: Array<[number, number]>) => spans.map(([start, end]) => ({ start, end }));
const base = { name: "C0001.MP4", duration: 10, hasSound: true };

describe("speech coverage", () => {
  it("counts overlapping words once", () => {
    expect(coveredSeconds(words([[0, 2], [1, 3], [5, 6]]))).toBe(4);
    expect(coveredSeconds(words([[2, 2], [Number.NaN, 4]]))).toBe(0);
  });
  it("is a share of the clip's length", () => {
    expect(clipSpeechShare(words([[0, 3]]), 10)).toBeCloseTo(0.3);
    expect(clipSpeechShare(words([[0, 3]]), 0)).toBe(0);
    expect(clipSpeechShare(words([[0, 30]]), 10)).toBe(1);
  });
});

describe("classifyClip", () => {
  it("more than 30% speech is Talking, exactly 30% is not", () => {
    expect(classifyClip({ ...base, words: words([[0, 3.1]]) })?.kind).toBe("talking");
    expect(classifyClip({ ...base, words: words([[0, 3]]) })?.kind).toBe("broll");
  });

  it("says the rule it used", () => {
    expect(classifyClip({ ...base, words: words([[0, 6]]) })?.reason).toBe("Speech covers 60% of the clip, more than 30%.");
    expect(classifyClip({ ...base, words: [] })?.reason).toBe("Speech covers 0% of the clip. Not a screen recording.");
    expect(classifyClip({ ...base, hasSound: false })?.reason).toBe("No sound. Not a screen recording.");
  });

  it("is not decided while a clip with sound has no transcript yet", () => {
    expect(classifyClip({ ...base })).toBeNull();
    expect(classifyClip({ ...base, words: null })).toBeNull();
  });

  it("a clip with no sound can never be Talking, and needs no transcript", () => {
    expect(classifyClip({ ...base, hasSound: false, words: words([[0, 10]]) })?.kind).toBe("broll");
  });

  it("the file name that says screen recording is Screen, even before the words arrive", () => {
    for (const name of ["Screen Recording 2026-05-01 at 10.00.00.mov", "ScreenRecording_05-01.mp4", "screen-recording.mp4", "my screen_recording.mov"]) {
      const kind = classifyClip({ ...base, name });
      expect(kind, name).toMatchObject({ kind: "screen", chosenBy: "cobble", reason: "The file name says screen recording." });
    }
  });

  it("a screen recording with a voice over it is Talking: speech comes first", () => {
    expect(classifyClip({ ...base, name: "Screen Recording 1.mov", words: words([[0, 8]]) })?.kind).toBe("talking");
  });

  it("Cobble's own recorder makes Screen", () => {
    expect(classifyClip({ ...base, recordedAsScreen: true, words: [] })).toMatchObject({ kind: "screen", reason: "Recorded with Cobble's screen recorder." });
  });

  it("no camera make or model and a UI-like frame is Screen; either alone is not", () => {
    expect(classifyClip({ ...base, words: [], hasCameraInfo: false, frameLooksLikeUi: true })?.kind).toBe("screen");
    expect(classifyClip({ ...base, words: [], hasCameraInfo: true, frameLooksLikeUi: true })?.kind).toBe("broll");
    expect(classifyClip({ ...base, words: [], hasCameraInfo: false, frameLooksLikeUi: false })?.kind).toBe("broll");
    expect(classifyClip({ ...base, words: [], frameLooksLikeUi: true })?.kind).toBe("broll");
  });
  it("a file named B-roll is B-roll, even with a flat, screen-like frame; a name that only contains the letters is not", () => {
    for (const name of ["broll-1.mp4", "B-roll coffee.mov", "shot_b_roll.mp4", "BROLL.MOV"]) {
      expect(classifyClip({ ...base, name, words: [], hasCameraInfo: false, frameLooksLikeUi: true })).toMatchObject({ kind: "broll", reason: "The file name says B-roll." });
    }
    expect(classifyClip({ ...base, name: "drumbroll.mp4", words: [], hasCameraInfo: false, frameLooksLikeUi: true })?.kind).toBe("screen");
    // Speech still comes first, and a clip with sound still waits for its words.
    expect(classifyClip({ ...base, name: "broll.mp4", words: [{ start: 0, end: 8 }] })?.kind).toBe("talking");
    expect(classifyClip({ ...base, name: "broll.mp4" })).toBeNull();
  });
});

/** A frame filled by `paint(x, y) → [r, g, b]`. */
function frame(width: number, height: number, paint: (x: number, y: number) => [number, number, number]) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      out.set([r, g, b, 255], (y * width + x) * 4);
    }
  return out;
}

describe("looksLikeUiFrame", () => {
  it("flat panels with text-like edges are a user interface", () => {
    // A dark title bar over a pale page with dark text-like dashes.
    const withText = frame(160, 90, (x, y) => (y < 8 ? [30, 30, 34] : x > 30 && x % 5 < 2 && y % 9 < 3 ? [20, 20, 20] : [250, 250, 250]));
    expect(looksLikeUiFrame(withText, 160, 90)).toBe(true);
  });

  it("noisy camera footage is not", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const photo = frame(160, 90, (x, y) => {
      const level = 90 + (x / 160) * 80 + (y / 90) * 20;
      return [level + rnd() * 6, level + rnd() * 6, level + rnd() * 6].map(Math.round) as [number, number, number];
    });
    expect(looksLikeUiFrame(photo, 160, 90)).toBe(false);
  });

  it("a plain flat wall (no edges) is not", () => {
    expect(looksLikeUiFrame(frame(160, 90, () => [30, 30, 30]), 160, 90)).toBe(false);
  });

  it("refuses a frame too small or short to read", () => {
    expect(looksLikeUiFrame(new Uint8ClampedArray(16), 2, 2)).toBe(false);
    expect(looksLikeUiFrame(new Uint8ClampedArray(10), 160, 90)).toBe(false);
  });
});

describe("hasCameraInfo", () => {
  const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
  it("finds the QuickTime and ©mak keys", () => {
    expect(hasCameraInfo(bytes("....mdta com.apple.quicktime.make ...."))).toBe(true);
    expect(hasCameraInfo(bytes("....udta ©mod ...."))).toBe(true);
  });
  it("finds nothing in a screen recording's header", () => {
    expect(hasCameraInfo(bytes("ftypqt  moov mvhd trak com.apple.quicktime.player.version"))).toBe(false);
    expect(hasCameraInfo(new Uint8Array(0))).toBe(false);
  });
});

describe("one sentence in a long quiet clip (prompt 29)", () => {
  const said = (count: number, gap = 0.1) => Array.from({ length: count }, (_, i) => ({ start: 20 + i * (0.3 + gap), end: 20.3 + i * (0.3 + gap) }));
  const clip = { name: "A001_C296.mov", duration: 61, hasSound: true, hasCameraInfo: true, frameLooksLikeUi: false };
  it("is a talking clip, or the plan never sees the line", () => {
    expect(classifyClip({ ...clip, words: said(9) })?.kind).toBe("talking");
  });
  it("is not one when the listener heard thanks in the noise", () => {
    const thanks = Array.from({ length: 40 }, (_, i) => ({ text: ["Thank", "you."][i % 2], start: i * 0.5, end: i * 0.5 + 0.3 }));
    expect(classifyClip({ ...clip, duration: 204, words: thanks })?.kind).toBe("broll");
  });
  it("is still B-roll with a word or two off camera, words far apart, or a name that says so", () => {
    expect(classifyClip({ ...clip, words: said(2) })?.kind).toBe("broll");
    expect(classifyClip({ ...clip, words: said(9, 2) })?.kind).toBe("broll");
    expect(classifyClip({ ...clip, name: "broll 3.mov", words: said(9) })?.kind).toBe("broll");
    expect(classifyClip({ ...clip, name: "Screen Recording 2.mov", words: said(9) })?.kind).toBe("screen");
  });
});
