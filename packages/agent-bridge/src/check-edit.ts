/** Compared with the project after an edit. The words are the only claim the tool makes. */

export type CheckStatus = "done" | "not_done" | "cant_tell";

export interface EditCheck {
  status: CheckStatus;
  summary: string;
}

export interface ClipView {
  id: string;
  trackId: string;
  startTime: number;
  duration: number;
  inPoint?: number;
  outPoint?: number;
  volume?: number;
  speed?: number;
  mediaId?: string;
  /** Seconds of sound fade at each end. */
  fadeIn?: number;
  fadeOut?: number;
  /** A fingerprint of the clip's grade and audio effects, so undoing a grade or an effect is a visible change. */
  look?: string;
}

export interface TextView {
  id: string;
  text: string;
  startTime: number;
  trackId?: string;
}

export interface ShapeView {
  id: string;
  startTime: number;
  shapeType?: string;
}

export interface SubtitleView {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  wordCount: number;
  style?: {
    fontFamily?: string;
    fontSize?: number;
    color?: string;
    position?: string;
  };
  animationStyle?: string;
}

export interface EditorView {
  duration: number;
  clips: ClipView[];
  textClips?: TextView[];
  shapeClips?: ShapeView[];
  subtitles?: SubtitleView[];
  playback?: {
    state: string;
    playhead: number;
    loopEnabled: boolean;
    loopStart: number;
    loopEnd: number;
    locked: string | null;
  };
  modal?: string | null;
}

export type Expectation =
  | { kind: "volume"; clipId: string; volume: number }
  | { kind: "speed"; clipId: string; speed: number }
  | { kind: "fades"; clipId: string; fadeIn?: number; fadeOut?: number }
  | { kind: "trim"; clipId: string; inPoint?: number; outPoint?: number }
  | { kind: "deleted"; clipIds: string[] }
  | { kind: "split"; clipId: string; time: number }
  | { kind: "moved"; clipId: string; startTime: number; trackId?: string }
  | { kind: "added-clip"; mediaId: string; trackId: string; startTime: number }
  | { kind: "added-text"; text: string; startTime: number }
  | { kind: "added-shape"; startTime: number; shapeType?: string }
  | { kind: "text"; clipId: string; text: string }
  | {
      kind: "caption-style";
      fontFamily: string;
      fontSize: number;
      color: string;
      position: string;
      animationStyle?: string;
    }
  | { kind: "words-per-caption"; maxWords: number }
  | { kind: "timeline"; clips: ClipView[]; subtitles?: SubtitleView[]; label: string }
  | { kind: "state-changed"; label: string }
  | { kind: "playing"; start: number; end: number }
  | { kind: "modal"; id: string; label: string };

const CLOSE = 0.02;

function secs(n: number): string {
  return `${Math.round(n * 1000) / 1000}s`;
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= CLOSE;
}

function clip(view: EditorView, id: string): ClipView | undefined {
  return view.clips.find((item) => item.id === id);
}

function placed(view: EditorView, id: string): { startTime: number } | undefined {
  return (
    clip(view, id) ??
    (view.textClips ?? []).find((item) => item.id === id) ??
    (view.shapeClips ?? []).find((item) => item.id === id)
  );
}

function done(summary: string): EditCheck {
  return { status: "done", summary: `Done. ${summary}` };
}

function notDone(summary: string): EditCheck {
  return { status: "not_done", summary: `Not done. ${summary}` };
}

function cantTell(summary: string): EditCheck {
  return { status: "cant_tell", summary: `Can't tell. ${summary}` };
}

function checkOne(
  expectation: Expectation,
  before: EditorView,
  after: EditorView,
): EditCheck {
  switch (expectation.kind) {
    case "volume": {
      const item = clip(after, expectation.clipId);
      if (!item || item.volume === undefined) {
        return notDone(`Clip ${expectation.clipId} is not on the timeline, so the volume was not set to ${expectation.volume}.`);
      }
      if (!near(item.volume, expectation.volume)) {
        return notDone(`Clip ${expectation.clipId} is at volume ${item.volume}, not ${expectation.volume}.`);
      }
      return done(`Clip ${expectation.clipId} is at volume ${expectation.volume}.`);
    }
    case "fades": {
      const item = clip(after, expectation.clipId);
      if (!item) return notDone(`Clip ${expectation.clipId} is not on the timeline, so its fades were not set.`);
      if (expectation.fadeIn !== undefined && !near(item.fadeIn ?? 0, expectation.fadeIn)) {
        return notDone(`Clip ${expectation.clipId} fades in over ${secs(item.fadeIn ?? 0)}, not ${secs(expectation.fadeIn)}.`);
      }
      if (expectation.fadeOut !== undefined && !near(item.fadeOut ?? 0, expectation.fadeOut)) {
        return notDone(`Clip ${expectation.clipId} fades out over ${secs(item.fadeOut ?? 0)}, not ${secs(expectation.fadeOut)}.`);
      }
      return done(`Clip ${expectation.clipId} fades in over ${secs(item.fadeIn ?? 0)} and out over ${secs(item.fadeOut ?? 0)}.`);
    }
    case "speed": {
      const item = clip(after, expectation.clipId);
      if (!item || item.speed === undefined) {
        return notDone(`Clip ${expectation.clipId} is not on the timeline, so the speed was not set to ${expectation.speed}.`);
      }
      if (!near(item.speed, expectation.speed)) {
        return notDone(`Clip ${expectation.clipId} is at ${item.speed}× speed, not ${expectation.speed}×.`);
      }
      return done(`Clip ${expectation.clipId} plays at ${expectation.speed}× speed.`);
    }
    case "trim": {
      const item = clip(after, expectation.clipId);
      if (!item) return notDone(`Clip ${expectation.clipId} is not on the timeline, so it was not trimmed.`);
      if (expectation.inPoint !== undefined && !near(item.inPoint ?? NaN, expectation.inPoint)) {
        return notDone(`Clip ${expectation.clipId} still starts at source ${secs(item.inPoint ?? 0)}, not ${secs(expectation.inPoint)}.`);
      }
      if (expectation.outPoint !== undefined && !near(item.outPoint ?? NaN, expectation.outPoint)) {
        return notDone(`Clip ${expectation.clipId} still ends at source ${secs(item.outPoint ?? 0)}, not ${secs(expectation.outPoint)}.`);
      }
      return done(`Clip ${expectation.clipId} is trimmed to the requested source range.`);
    }
    case "deleted": {
      const still = expectation.clipIds.flatMap((id) => {
        const found = placed(after, id);
        return found ? [`${id} (still at ${secs(found.startTime)})`] : [];
      });
      if (still.length) return notDone(`These clips are still on the timeline: ${still.join(", ")}.`);
      return done(`Removed ${expectation.clipIds.length === 1 ? "that clip" : `${expectation.clipIds.length} clips`}.`);
    }
    case "split": {
      const item = clip(after, expectation.clipId);
      if (!item) return notDone(`Clip ${expectation.clipId} is not on the timeline, so it was not split.`);
      const end = item.startTime + item.duration;
      const leftKept = near(end, expectation.time) || near(item.startTime, expectation.time);
      const sibling = after.clips.find(
        (other) => other.id !== item.id && other.trackId === item.trackId && (near(other.startTime, expectation.time) || near(other.startTime + other.duration, expectation.time)),
      );
      if (!leftKept || !sibling) {
        return notDone(
          `Clip ${expectation.clipId} still runs ${secs(item.startTime)}–${secs(end)}. A split at ${secs(expectation.time)} would leave two clips meeting there.`,
        );
      }
      return done(`Split clip ${expectation.clipId} at ${secs(expectation.time)}.`);
    }
    case "moved": {
      const item = clip(after, expectation.clipId);
      if (!item) return notDone(`Clip ${expectation.clipId} is not on the timeline, so it was not moved.`);
      if (!near(item.startTime, expectation.startTime)) {
        return notDone(`Clip ${expectation.clipId} is at ${secs(item.startTime)}, not ${secs(expectation.startTime)}.`);
      }
      if (expectation.trackId && item.trackId !== expectation.trackId) {
        return notDone(`Clip ${expectation.clipId} is on track ${item.trackId}, not ${expectation.trackId}.`);
      }
      return done(`Clip ${expectation.clipId} now starts at ${secs(expectation.startTime)}.`);
    }
    case "added-clip": {
      const created = after.clips.find(
        (item) =>
          item.mediaId === expectation.mediaId &&
          item.trackId === expectation.trackId &&
          near(item.startTime, expectation.startTime) &&
          !before.clips.some((old) => old.id === item.id),
      );
      if (!created) {
        return notDone(
          `No new clip of media ${expectation.mediaId} is on track ${expectation.trackId} at ${secs(expectation.startTime)}.`,
        );
      }
      return done(`Added a clip of that media at ${secs(expectation.startTime)}.`);
    }
    case "added-text": {
      const created = (after.textClips ?? []).find(
        (item) => item.text === expectation.text && near(item.startTime, expectation.startTime),
      );
      if (!created) return notDone(`The text “${expectation.text}” is not on the timeline at ${secs(expectation.startTime)}.`);
      return done(`Added the text “${expectation.text}” at ${secs(expectation.startTime)}.`);
    }
    case "added-shape": {
      const created = (after.shapeClips ?? []).find(
        (item) =>
          near(item.startTime, expectation.startTime) &&
          (!expectation.shapeType || item.shapeType === expectation.shapeType) &&
          !(before.shapeClips ?? []).some((old) => old.id === item.id),
      );
      if (!created) return notDone(`No new shape is on the timeline at ${secs(expectation.startTime)}.`);
      return done(`Added a ${created.shapeType ?? "shape"} at ${secs(expectation.startTime)}.`);
    }
    case "text": {
      const item = (after.textClips ?? []).find((entry) => entry.id === expectation.clipId);
      if (!item) return notDone(`Text clip ${expectation.clipId} is not in the project.`);
      if (item.text !== expectation.text) {
        return notDone(`That text still says “${item.text}”, not “${expectation.text}”.`);
      }
      return done(`The text now says “${expectation.text}”.`);
    }
    case "caption-style": {
      const cues = after.subtitles ?? [];
      if (!cues.length) return notDone("There are no captions to style.");
      const miss = cues.find(
        (cue) =>
          cue.style?.fontFamily !== expectation.fontFamily ||
          cue.style?.fontSize !== expectation.fontSize ||
          cue.style?.color !== expectation.color ||
          cue.style?.position !== expectation.position ||
          (expectation.animationStyle !== undefined && cue.animationStyle !== expectation.animationStyle),
      );
      if (miss) {
        return notDone(
          `Caption “${miss.text}” is ${miss.style?.fontFamily ?? "unstyled"} ${miss.style?.fontSize ?? "?"}px ${miss.style?.color ?? ""} at ${miss.style?.position ?? "an unknown position"}, not ${expectation.fontFamily} ${expectation.fontSize}px ${expectation.color} at ${expectation.position}.`,
        );
      }
      return done(`Captions use ${expectation.fontFamily} at ${expectation.position}.`);
    }
    case "words-per-caption": {
      const flatten = (cues: readonly SubtitleView[]) =>
        cues.map((cue) => cue.text.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ");
      const beforeWords = flatten(before.subtitles ?? []);
      const afterCues = after.subtitles ?? [];
      const long = afterCues.find((cue) => cue.wordCount > expectation.maxWords);
      if (!beforeWords) {
        // First captions, made from the transcript (AUDIT.md M8: this used to say Can't tell).
        if (!afterCues.length) return notDone("No captions were made.");
        if (long) return notDone(`A new caption has ${long.wordCount} words (“${long.text}”). The maximum is ${expectation.maxWords}.`);
        return done(`Made ${afterCues.length} captions from the transcript, at most ${expectation.maxWords} words each.`);
      }
      if (long) {
        return notDone(
          `A caption still has ${long.wordCount} words (“${long.text}”). The maximum is ${expectation.maxWords}.`,
        );
      }
      const afterWords = flatten(afterCues);
      if (afterWords !== beforeWords) {
        return notDone(`The caption words changed. They were “${beforeWords}”. They are now “${afterWords}”.`);
      }
      return done(`Captions are at most ${expectation.maxWords} words each.`);
    }
    case "timeline": {
      const problems: string[] = [];
      for (const expected of expectation.clips) {
        const item = clip(after, expected.id);
        if (!item) {
          problems.push(`clip ${expected.id} is missing`);
          continue;
        }
        if (!near(item.startTime, expected.startTime) || !near(item.duration, expected.duration) || item.trackId !== expected.trackId) {
          problems.push(
            `clip ${expected.id} is at ${secs(item.startTime)} for ${secs(item.duration)} on ${item.trackId}, not ${secs(expected.startTime)} for ${secs(expected.duration)} on ${expected.trackId}`,
          );
        }
      }
      for (const item of after.clips) {
        if (!expectation.clips.some((expected) => expected.id === item.id)) {
          problems.push(`clip ${item.id} is still on the timeline at ${secs(item.startTime)}`);
        }
      }
      for (const expected of expectation.subtitles ?? []) {
        const cue = (after.subtitles ?? []).find((item) => item.id === expected.id);
        if (!cue) {
          problems.push(`caption ${expected.id} is missing`);
          continue;
        }
        if (!near(cue.startTime, expected.startTime) || !near(cue.endTime, expected.endTime)) {
          problems.push(
            `caption “${cue.text}” runs ${secs(cue.startTime)}–${secs(cue.endTime)}, not ${secs(expected.startTime)}–${secs(expected.endTime)}`,
          );
        }
      }
      if (problems.length) return notDone(`${expectation.label} ${problems.join("; ")}.`);
      return done(`${expectation.label} The timeline is ${secs(after.duration)}.`);
    }
    case "state-changed": {
      if (fingerprint(before) === fingerprint(after)) {
        return notDone(`${expectation.label}, but the project looks the same.`);
      }
      return done(expectation.label);
    }
    case "playing": {
      const playback = after.playback;
      if (!playback) return cantTell("Playback state could not be read.");
      if (playback.locked) return notDone(`Playback is locked (${playback.locked}).`);
      if (playback.state !== "playing") return notDone(`The preview is ${playback.state}, not playing.`);
      if (!playback.loopEnabled || !near(playback.loopStart, expectation.start) || !near(playback.loopEnd, expectation.end)) {
        return notDone(
          `The loop is ${playback.loopEnabled ? `${secs(playback.loopStart)}–${secs(playback.loopEnd)}` : "off"}, not ${secs(expectation.start)}–${secs(expectation.end)}.`,
        );
      }
      if (!near(playback.playhead, expectation.start)) {
        return notDone(`The playhead is at ${secs(playback.playhead)}, not ${secs(expectation.start)}.`);
      }
      return done(`Playing ${secs(expectation.start)} to ${secs(expectation.end)}.`);
    }
    case "modal": {
      if (after.modal === undefined) return cantTell("The open dialog could not be read.");
      if (after.modal !== expectation.id) {
        return notDone(`${expectation.label} The open dialog is ${after.modal ?? "none"}.`);
      }
      return done(expectation.label);
    }
    default: {
      const never: never = expectation;
      return cantTell(`No check is defined for ${JSON.stringify(never)}.`);
    }
  }
}

function fingerprint(view: EditorView): string {
  return JSON.stringify({
    duration: view.duration,
    clips: view.clips.map((item) => [item.id, item.trackId, item.startTime, item.duration, item.volume, item.speed, item.inPoint, item.outPoint, item.look ?? null]),
    text: (view.textClips ?? []).map((item) => [item.id, item.text, item.startTime]),
    shapes: (view.shapeClips ?? []).map((item) => [item.id, item.startTime, item.shapeType]),
    // Style and animation are part of what the person sees (AUDIT.md M8: undoing a style looked like no change).
    cues: (view.subtitles ?? []).map((item) => [item.id, item.text, item.startTime, item.endTime, item.wordCount, item.style ?? null, item.animationStyle ?? null]),
  });
}

export function checkEdit(
  expectations: readonly Expectation[],
  before: EditorView,
  after: EditorView | null,
): EditCheck {
  if (!after) {
    return cantTell("The project could not be read after the edit, so it is not claimed.");
  }
  if (!expectations.length) {
    return cantTell("There was nothing to compare against the project.");
  }
  const checks = expectations.map((expectation) => checkOne(expectation, before, after));
  const failed = checks.find((check) => check.status === "not_done");
  if (failed) return failed;
  const unknown = checks.find((check) => check.status === "cant_tell");
  if (unknown) return unknown;
  return done(checks.map((check) => check.summary.replace(/^Done\. /, "")).join(" "));
}
