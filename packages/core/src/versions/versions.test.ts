import { describe, expect, it } from "vitest";
import { exportVersionBundle } from "./export-versions";
import {
  addVersion,
  createVersionSet,
  deleteVersion,
  versionDifference,
  diffVersions,
  editVersion,
  forkVersion,
  makeMain,
  redoVersion,
  switchVersion,
  undoVersion,
  versionFileName,
  type VersionEdits,
} from "./versions";

const base = (): VersionEdits => ({
  opening: "The camera has a bright screen.",
  clips: [{ id: "c1", mediaId: "talk", track: "main", start: 0, duration: 8, inPoint: 3.2, outPoint: 11.2, volume: 1, speed: 1 }],
  captions: [{ id: "cap", text: "bright screen", start: 0.2, end: 1.2, style: "bold" }],
  broll: [],
});

const bytes = (version: { id: string; edits: VersionEdits }) => new TextEncoder().encode(JSON.stringify(version.edits));

// These tests check the stored cut only. They passed while switching version
// left the on-screen timeline unchanged. The browser test
// e2e/agent-bridge-tools.spec.ts reads the timeline after a switch.
describe("versions", () => {
  it("keeps an edit inside the version it was aimed at", () => {
    let set = createVersionSet(base());
    set = forkVersion(set, "Question hook");
    const before = JSON.stringify(set.versions[0].edits);
    set = editVersion(set, "v2", (edits) => ({ ...edits, opening: "What if the screen was the product?" }));
    expect(JSON.stringify(set.versions[0].edits)).toBe(before);
    expect(set.versions[1].edits.opening).toMatch(/What if/);
    expect(() => editVersion(set, "v1", (edits) => edits)).toThrow(/not the one in front/);
  });

  it("undoes only the version that changed", () => {
    let set = forkVersion(createVersionSet(base()), "Faster");
    set = editVersion(set, "v2", (edits) => ({ ...edits, clips: edits.clips.map((clip) => ({ ...clip, speed: 1.2 })) }));
    set = switchVersion(set, "v1");
    const untouched = undoVersion(set, "v1");
    expect(untouched.versions[0].edits.clips[0].speed).toBe(1);
    set = switchVersion(set, "v2");
    set = undoVersion(set);
    expect(set.versions[1].edits.clips[0].speed).toBe(1);
    set = redoVersion(set);
    expect(set.versions[1].edits.clips[0].speed).toBe(1.2);
    expect(set.versions[0].undo).toEqual([]);
  });

  it("names export files and writes what differs", () => {
    let set = forkVersion(createVersionSet(base(), "Main"), "Question hook");
    set = editVersion(set, "v2", (edits) => ({ ...edits, opening: "What if the screen was the product?" }));
    set = makeMain(set, "v1");
    const files = exportVersionBundle(set, "Cobble launch", ["v1", "v2"], (version) => bytes(version));
    expect(files.map((file) => file.name)).toEqual([
      "cobble-launch-v1-main.mp4",
      "cobble-launch-v2-question-hook.mp4",
      "cobble-launch-versions.txt",
    ]);
    const note = new TextDecoder().decode(files[2].bytes);
    expect(note).toContain("What if the screen");
    expect(versionFileName("Cobble launch", 2, "Question hook")).toBe("cobble-launch-v2-question-hook.mp4");
    expect(diffVersions(set.versions[0], set.versions[1]).opening).toBe(true);
  });
});

describe("variations", () => {
  it("adds a copy without bringing it to the front", () => {
    const set = createVersionSet(base());
    const { set: next, id } = addVersion(set, "v1", "Faster", "faster pace");
    expect(id).toBe("v2");
    expect(next.currentId).toBe("v1");
    expect(next.versions[0]).toEqual(set.versions[0]);
    expect(next.versions[1]).toMatchObject({ name: "Faster", brief: "faster pace", edits: base() });
    expect(() => addVersion(set, "v9", "x")).toThrow("No version v9");
  });
  it("never reuses the id of a version that is still there", () => {
    let { set } = addVersion(createVersionSet(base()), "v1", "a");
    ({ set } = addVersion(set, "v1", "b"));
    set = deleteVersion(set, "v2");
    expect(addVersion(set, "v1", "c").id).toBe("v4");
  });
  const differs = (change: (edits: VersionEdits) => void) => {
    const main = createVersionSet(base()).versions[0];
    const edits = base();
    change(edits);
    return versionDifference(main, { ...main, edits });
  };
  it("says in one line what a viewer would notice", () => {
    expect(differs(() => undefined)).toBe("");
    expect(differs((e) => { e.opening = "Is your screen too dim?"; })).toBe("Opens with “Is your screen too dim?”");
    expect(differs((e) => { e.clips[0].duration = 6.4; e.clips[0].speed = 1.25; })).toBe("6.4 s, was 8.0 s");
    expect(differs((e) => { e.captions[0].style = "other"; })).toBe("Different caption style");
    expect(differs((e) => { e.captions = []; })).toBe("No captions");
    expect(differs((e) => { e.overlays = ["a title"]; })).toBe("Different titles or motion");
  });
  it("says captions are bigger, with both sizes", () => {
    const main = createVersionSet(base()).versions[0];
    const at = (size: number) => ({ ...main, edits: { ...base(), captions: [{ ...base().captions[0], style: JSON.stringify(["Inter", size, "#fff", "bottom", null]) }] } });
    expect(versionDifference(at(48), at(72))).toBe("Captions bigger (72, was 48)");
  });
});
