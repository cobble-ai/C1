import { describe, expect, it } from "vitest";
import { editingTrackKindOf, ensureTrack, findEditingTrack, trackForClip } from "./ensure-track";

type T = { id: string; type: "video" | "audio" | "text" | "image" | "graphics"; name: string; role?: "general" | "dialogue" | "music" };
const main: T = { id: "main", type: "video", name: "Main", role: "general" };

describe("ensure track", () => {
  it("finds the track that is there", () => {
    const tracks: T[] = [{ id: "t", type: "text", name: "Words" }, main, { id: "d", type: "audio", name: "Voice", role: "dialogue" }];
    expect(ensureTrack(tracks, "main")).toEqual({ trackId: "main" });
    expect(ensureTrack(tracks, "titles")).toEqual({ trackId: "t" });
    expect(ensureTrack(tracks, "dialogue")).toEqual({ trackId: "d" });
    expect(findEditingTrack(tracks, "music")).toBeUndefined();
  });

  it("makes a missing track at the place it always had, in a new project that has only Main", () => {
    expect(ensureTrack([main], "broll", "b").add).toEqual({ trackType: "video", trackId: "b", name: "B-roll", role: "general", mode: "standard", position: 0 });
    expect(ensureTrack([main], "titles", "t").add).toMatchObject({ trackType: "text", name: "Titles", position: 0 });
    expect(ensureTrack([main], "dialogue", "d").add).toMatchObject({ trackType: "audio", role: "dialogue", position: 1 });
    const withDialogue: T[] = [main, { id: "d", type: "audio", name: "Dialogue", role: "dialogue" }];
    expect(ensureTrack(withDialogue, "music", "m").add).toMatchObject({ trackType: "audio", role: "music", position: 2 });
    expect(ensureTrack([main, { id: "m", type: "audio", name: "Music", role: "music" }], "dialogue", "d").add).toMatchObject({ position: 1 });
  });

  it("puts a library clip on a track named by an agent, made if missing, and refuses one that cannot hold it", () => {
    expect(trackForClip([main], "main", "video")).toEqual({ trackId: "main" });
    expect(trackForClip([main], "B-roll", "video")).toMatchObject({ add: { name: "B-roll", position: 0 } });
    expect(trackForClip([main], "music", "audio")).toMatchObject({ add: { name: "Music", trackType: "audio" } });
    expect(trackForClip([main], "Music", "video")).toHaveProperty("error");
    expect(trackForClip([main], "nowhere", "video")).toHaveProperty("error");
    expect(editingTrackKindOf(" b_roll ")).toBe("broll");
  });
});
