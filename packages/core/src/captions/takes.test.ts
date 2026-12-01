import { describe, expect, it } from "vitest";
import { buildTranscript } from "./transcript";
import { buildTakeLines, type TakeSource } from "./takes";
import { defaultTake } from "./take-board";

/**
 * A recording written as phrases: each is spoken at 0.3 s per word after `gap` seconds of silence.
 * "Today we're— " style breaks are part of the text, as Whisper writes them.
 */
function recording(
  phrases: Array<[gap: number, text: string]>,
  options: { hash?: string; tail?: number } = {},
): TakeSource {
  let at = 0;
  const cues = phrases.map(([gap, text], i) => {
    at += gap;
    const words = text.split(" ").map((token) => {
      const word = { text: token, startTime: at, endTime: at + 0.3 };
      at += 0.3;
      return word;
    });
    return { id: `c${i}`, text, startTime: words[0].startTime, endTime: words[words.length - 1].endTime, words };
  });
  const hash = options.hash ?? "H1";
  return {
    mediaId: `media-${hash}`,
    mediaHash: hash,
    mediaName: `${hash}.mp4`,
    duration: at + (options.tail ?? 0.5),
    words: buildTranscript(cues).words,
  };
}

const texts = (source: TakeSource | TakeSource[]) =>
  buildTakeLines(Array.isArray(source) ? source : [source]).map((line) => line.takes.map((take) => take.text));

describe("buildTakeLines: stretches", () => {
  it("keeps continuous speech together and ends a stretch at a silence", () => {
    expect(texts(recording([[0, "Welcome to the channel."], [0.1, "It is good to see you."]]))).toEqual([
      ["Welcome to the channel. It is good to see you."],
    ]);
    expect(texts(recording([[0, "Welcome to the channel."], [1, "The battery lasts all day."]]))).toEqual([
      ["Welcome to the channel."],
      ["The battery lasts all day."],
    ]);
  });

  it("gives each take its words and source times", () => {
    const [line] = buildTakeLines([recording([[2, "Hello there everyone."]])]);
    const [take] = line.takes;
    expect(take.words.map((word) => word.text)).toEqual(["Hello", "there", "everyone."]);
    expect(take.start).toBeCloseTo(2);
    expect(take.end).toBeCloseTo(2.9);
    expect(take).toMatchObject({ id: "H1:2000", mediaId: "media-H1", mediaName: "H1.mp4" });
    expect(line.id).toBe(take.id);
  });

  it("ends a stretch where the speaker changes", () => {
    const source = recording([[0, "Is it ready?"], [0.1, "Yes it is."]]);
    const words = source.words.map((word, i) => ({ ...word, speaker: i < 3 ? "A" : "B" }));
    expect(texts({ ...source, words })).toHaveLength(2);
  });
});

describe("buildTakeLines: grouping", () => {
  it("groups repeated attempts at one line and keeps different lines apart", () => {
    expect(
      texts(
        recording([
          [0, "Today we are going to test the camera."],
          [2, "Today we're going to test this camera."],
          [2, "Today we are going to test this camera."],
          [2, "The battery lasts about nine hours."],
        ]),
      ),
    ).toEqual([
      [
        "Today we are going to test the camera.",
        "Today we're going to test this camera.",
        "Today we are going to test this camera.",
      ],
      ["The battery lasts about nine hours."],
    ]);
  });

  it("joins an abandoned opening to the finished attempt", () => {
    expect(
      texts(recording([[0, "The first thing you"], [1.2, "The first thing you notice is the weight."]])),
    ).toEqual([["The first thing you", "The first thing you notice is the weight."]]);
  });

  it("joins an abandoned opening that was given a full stop, when it is begun again straight after", () => {
    const [line, ...rest] = buildTakeLines([
      recording([[0, "The microphone picks up."], [1, "The microphone picks up my voice clearly, even next to a road."]]),
    ]);
    expect(rest).toEqual([]);
    expect(line.takes[0].signals).toMatchObject({ cutOff: true, restart: true });
    expect(line.takes[1].signals).toMatchObject({ cutOff: false, restart: false });
    expect(
      texts(recording([[0, "The microphone picks up."], [30, "The microphone picks up my voice clearly, even next to a road."]])),
    ).toHaveLength(2);
  });

  it("still joins a broken-off attempt whose last word was heard wrong", () => {
    const [line, ...rest] = buildTakeLines([
      recording([[0, "The battery lasts 4."], [1, "The battery lasts for about nine hours of normal recording."]]),
    ]);
    expect(rest).toEqual([]);
    expect(line.takes[0].signals).toMatchObject({ cutOff: true, restart: true });
    expect(
      texts(recording([[0, "This is the first."], [1, "This is the second one we tried."]])),
    ).toHaveLength(2);
  });

  it("does not prefer a later fragment of the line just because it ends with a full stop", () => {
    const [line] = buildTakeLines([
      recording([[0, "The microphone picks up my voice clearly, even next to a road."], [1, "The microphone picks up."]]),
    ]);
    expect(line.takes.map((take) => take.signals.cutOff)).toEqual([false, true]);
    expect(defaultTake(line.takes)).toBe(line.takes[0]);
  });

  it("keeps a leading hesitation with the line it leads into", () => {
    const lines = texts(recording([[0, "Um."], [0.3, "The strap is wide."]]));
    expect(lines).toEqual([["Um. The strap is wide."]]);
  });

  it("joins a one-word false start only when it was broken off", () => {
    expect(texts(recording([[0, "So—"], [1, "So the screen is brighter."]]))).toHaveLength(1);
    expect(texts(recording([[0, "So."], [1, "So the screen is brighter."]]))).toHaveLength(2);
  });

  it("does not group lines that merely open the same way", () => {
    expect(
      texts(recording([[0, "I use it every single day."], [1, "I use it for travel and nothing else."]])),
    ).toHaveLength(2);
  });

  it("splits a restart made without a real pause", () => {
    expect(texts(recording([[0, "We took it to the"], [0.4, "we took it to the beach last week."]]))).toEqual([
      ["We took it to the", "we took it to the beach last week."],
    ]);
  });

  it("does not split a deliberate repetition spoken straight through", () => {
    expect(texts(recording([[0, "We went to the shop and we went to the park."]]))).toEqual([
      ["We went to the shop and we went to the park."],
    ]);
  });

  it("ignores hesitations when comparing, and stretches that are only a hesitation", () => {
    const lines = texts(
      recording([
        [0, "Um this lens is sharp."],
        [1, "Uh."],
        [1, "This lens is, uh, sharp."],
      ]),
    );
    expect(lines).toEqual([["Um this lens is sharp.", "This lens is, uh, sharp."]]);
  });

  it("groups attempts across files and reads a duplicate file once", () => {
    const a = recording([[0, "Thanks for watching the whole video."]]);
    const b = recording([[0, "Thanks for watching this whole video."]], { hash: "H2" });
    expect(texts([a, b, a])).toEqual([
      ["Thanks for watching the whole video.", "Thanks for watching this whole video."],
    ]);
  });

  it("returns nothing for silence", () => {
    expect(buildTakeLines([{ ...recording([[0, "x"]]), words: [] }])).toEqual([]);
  });
});

describe("buildTakeLines: signals", () => {
  const takesOf = (source: TakeSource) => buildTakeLines([source]).flatMap((line) => line.takes);

  it("marks a cut-off ending", () => {
    const [broken, whole] = takesOf(
      recording([[0, "The zoom goes all the"], [1, "The zoom goes all the way to ten."]]),
    );
    expect(broken.signals.cutOff).toBe(true);
    expect(whole.signals.cutOff).toBe(false);
  });

  it("marks a dash or trailing ellipsis as cut off", () => {
    expect(takesOf(recording([[0, "And then it just—"]]))[0].signals.cutOff).toBe(true);
    expect(takesOf(recording([[0, "And then it just..."]]))[0].signals.cutOff).toBe(true);
  });

  it("judges an unpunctuated transcript by its last word", () => {
    const [dangling, finished] = takesOf(
      recording([[0, "we packed the camera and"], [1, "then we drove north"]]),
    );
    expect(dangling.signals.cutOff).toBe(true);
    expect(finished.signals.cutOff).toBe(false);
  });

  it("marks an abandoned attempt and a false start inside a take as restarts", () => {
    const [abandoned, retried] = takesOf(
      recording([[0, "This button turns the"], [1, "This button turns the light on."]]),
    );
    expect(abandoned.signals.restart).toBe(true);
    expect(retried.signals.restart).toBe(false);
    expect(takesOf(recording([[0, "It is it is very light."]]))[0].signals.restart).toBe(true);
    expect(takesOf(recording([[0, "It is very very light."]]))[0].signals.restart).toBe(false);
  });

  it("lists hesitation fillers but not ordinary words", () => {
    const [take] = takesOf(recording([[0, "Um, I like the, uh, colour."]]));
    expect(take.signals.fillers).toEqual(["um", "uh"]);
  });

  it("measures the pauses around a take, including the file's start and end", () => {
    const [first, second, third] = takesOf(
      recording([[3, "One is the lens."], [1, "Two is the strap."], [2.5, "Three is the case."]], { tail: 4 }),
    );
    expect(first.signals).toMatchObject({ longPauseBefore: true, longPauseAfter: false });
    expect(first.signals.pauseBefore).toBeCloseTo(3);
    expect(second.signals.pauseAfter).toBeCloseTo(2.5);
    expect(second.signals).toMatchObject({ longPauseBefore: false, longPauseAfter: true });
    expect(third.signals.pauseAfter).toBeCloseTo(4);
    expect(third.signals.longPauseAfter).toBe(true);
  });

  it("leaves the final pause unknown when the media length is unknown", () => {
    const [take] = takesOf({ ...recording([[0, "Done."]]), duration: 0 });
    expect(take.signals.pauseAfter).toBeNull();
    expect(take.signals.longPauseAfter).toBe(false);
  });
});
