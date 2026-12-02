/**
 * Pass checks for the follow-up requests. Written before any scored round.
 * Do not change these to make a later round look better.
 */

export interface FollowUpVersion {
  id: string;
  opening: string;
  /** Everything after the opening, so a hook change is the only difference. */
  tail: string;
  captions: string;
  broll: string;
}

export interface FollowUpOverlay {
  start: number;
  end: number;
  code: string;
}

export interface FollowUpSnap {
  versions: FollowUpVersion[];
  captionWords: number[];
  /** Seconds of silence still in the cut. */
  silenceSeconds: number;
  order: string[];
  chosen: Record<string, string>;
  overlays: FollowUpOverlay[];
  exportNames: string[];
}

export interface FollowUpCheck {
  id: string;
  pass: boolean;
  detail: string;
}

function result(id: string, pass: boolean, detail: string): FollowUpCheck {
  return { id, pass, detail };
}

/** Three versions, each with a different opening, and nothing else different. */
export function checkThreeHooks(snap: FollowUpSnap): FollowUpCheck {
  const id = "three-hooks";
  if (snap.versions.length < 3) return result(id, false, `Found ${snap.versions.length} versions.`);
  const openings = snap.versions.map((version) => version.opening.trim());
  if (openings.some((opening) => opening.length === 0)) return result(id, false, "A version has no opening.");
  if (new Set(openings).size !== openings.length) return result(id, false, "Two versions share an opening.");
  const same = (pick: (version: FollowUpVersion) => string) => new Set(snap.versions.map(pick)).size === 1;
  if (!same((version) => version.tail) || !same((version) => version.captions) || !same((version) => version.broll)) {
    return result(id, false, "Versions differ in more than the opening.");
  }
  return result(id, true, "Three openings, and the rest matches.");
}

/** An overlay shows the spoken number at the moment it is said. */
export function checkCountingNumber(snap: FollowUpSnap, spokenNumber: number, saidAt: number): FollowUpCheck {
  const id = "counting-number";
  const digits = String(spokenNumber);
  const hit = snap.overlays.some((overlay) => overlay.code.includes(digits) && saidAt >= overlay.start - 0.5 && saidAt <= overlay.end + 0.5);
  if (!hit) return result(id, false, "No overlay shows that number where it is said.");
  return result(id, true, "The number is on screen when it is said.");
}

/** Pauses got shorter. The chosen takes and their order did not change. */
export function checkTighterPauses(before: FollowUpSnap, after: FollowUpSnap): FollowUpCheck {
  const id = "tighter-pauses";
  if (JSON.stringify(after.order) !== JSON.stringify(before.order)) return result(id, false, "The order changed.");
  if (JSON.stringify(after.chosen) !== JSON.stringify(before.chosen)) return result(id, false, "The chosen takes changed.");
  if (!(after.silenceSeconds < before.silenceSeconds - 0.05)) return result(id, false, "The silence did not get shorter.");
  return result(id, true, "The same cut, with less silence.");
}

/** Every caption is at most three words, and there is at least one. */
export function checkCaptionsMaxThree(snap: FollowUpSnap): FollowUpCheck {
  const id = "captions-max-three";
  if (snap.captionWords.length === 0) return result(id, false, "There are no captions.");
  const over = snap.captionWords.filter((count) => count > 3).length;
  if (over > 0) return result(id, false, `${over} captions are longer than three words.`);
  return result(id, true, "No caption is longer than three words.");
}

/** Undo put the cut back to the snapshot from before the last request. */
export function checkUndoLast(before: FollowUpSnap, after: FollowUpSnap): FollowUpCheck {
  const id = "undo-last";
  const body = (snap: FollowUpSnap) => JSON.stringify({
    versions: snap.versions,
    captionWords: snap.captionWords,
    silenceSeconds: snap.silenceSeconds,
    order: snap.order,
    chosen: snap.chosen,
    overlays: snap.overlays,
  });
  if (body(before) !== body(after)) return result(id, false, "The cut did not return to the previous state.");
  return result(id, true, "The last change is gone.");
}

/** Every version has a named export file. */
export function checkExportAll(snap: FollowUpSnap): FollowUpCheck {
  const id = "export-all";
  if (snap.versions.length === 0) return result(id, false, "There are no versions to export.");
  const missing = snap.versions.filter((version) => !snap.exportNames.some((name) => name.includes(version.id)));
  if (missing.length > 0) return result(id, false, `Missing an export for ${missing.map((version) => version.id).join(", ")}.`);
  return result(id, true, "Every version has an export.");
}
