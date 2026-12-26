import { describe, expect, it, vi } from "vitest";
import type { MediaItem, Subtitle } from "@openreel/core";
import { MemoryTranscriptBackend, SourceTranscriptStorage } from "../services/source-transcripts/storage";
import { createSourceTranscriptStore, type SourceTranscriptDeps } from "./source-transcript-store";

const cues: Subtitle[] = [
  { id: "a", text: "Hello there world", startTime: 1, endTime: 4, words: [
    { text: "Hello", startTime: 1, endTime: 1.5 },
    { text: "there", startTime: 1.5, endTime: 2 },
    { text: "world", startTime: 2, endTime: 4 },
  ] },
];

const media = (id: string, duration = 10): MediaItem =>
  ({ id, name: `${id}.mp4`, type: "video", blob: null, fileHandle: null, metadata: { duration } }) as unknown as MediaItem;

function setup(blobs: Record<string, Blob | null>, hashes: Map<Blob, string>, backend = new MemoryTranscriptBackend()) {
  const transcribe = vi.fn(async (_m: MediaItem, onProgress: (f: number | null, msg: string) => void) => {
    onProgress(0.5, "Transcribing");
    return cues;
  });
  const deps: SourceTranscriptDeps = {
    storage: new SourceTranscriptStorage(backend),
    hash: async (blob) => hashes.get(blob) ?? "unknown",
    blobOf: async (m) => blobs[m.id] ?? null,
    transcribe,
  };
  return { store: createSourceTranscriptStore(deps), transcribe, backend, blobs, deps };
}

describe("source transcript store", () => {
  it("transcribes once, saves by media hash, and a fresh session reloads it without transcribing", async () => {
    const blob = new Blob(["a"]);
    const hashes = new Map([[blob, "H1"]]);
    const first = setup({ m1: blob }, hashes);
    const entry = await first.store.getState().transcribe(media("m1"));
    expect(entry.status).toBe("ready");
    expect(entry.transcript?.words.map((w) => w.text)).toEqual(["Hello", "there", "world"]);
    expect(first.backend.values.has("H1")).toBe(true);

    // New page load: empty store, same IndexedDB contents.
    const second = setup({ m1: blob }, hashes, first.backend);
    expect((await second.store.getState().refresh(media("m1"))).status).toBe("ready");
    expect(second.store.getState().entries.m1.transcript?.words).toHaveLength(3);
    expect(second.transcribe).not.toHaveBeenCalled();
  });

  it("shares one transcription between concurrent requests", async () => {
    const blob = new Blob(["a"]);
    const { store, transcribe } = setup({ m1: blob }, new Map([[blob, "H1"]]));
    await Promise.all([store.getState().transcribe(media("m1")), store.getState().transcribe(media("m1"))]);
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it("drops the transcript when the media is relinked to different content", async () => {
    const original = new Blob(["a"]);
    const replacement = new Blob(["bb"]);
    const hashes = new Map([[original, "H1"], [replacement, "H2"]]);
    const ctx = setup({ m1: original }, hashes);
    await ctx.store.getState().transcribe(media("m1"));
    ctx.blobs.m1 = replacement;
    const entry = await ctx.store.getState().refresh(media("m1"));
    expect(entry.status).toBe("none");
    expect(entry.relinked).toBe(true);
    expect(entry.transcript).toBeUndefined();
    // Relinking back to the original finds the cached transcript again.
    ctx.blobs.m1 = original;
    expect((await ctx.store.getState().refresh(media("m1"))).status).toBe("ready");
  });

  it("does not use a stored record whose duration disagrees with the linked media", async () => {
    const blob = new Blob(["a"]);
    const ctx = setup({ m1: blob }, new Map([[blob, "H1"]]));
    await ctx.store.getState().transcribe(media("m1", 10));
    const fresh = setup({ m1: blob }, new Map([[blob, "H1"]]), ctx.backend);
    expect((await fresh.store.getState().refresh(media("m1", 60))).status).toBe("none");
  });

  it("projects with no stored transcripts load cleanly, and offline media is reported", async () => {
    const blob = new Blob(["a"]);
    const { store } = setup({ m1: blob, m2: null }, new Map([[blob, "H1"]]));
    await store.getState().refreshAll([media("m1"), media("m2")]);
    expect(store.getState().entries.m1.status).toBe("none");
    expect(store.getState().entries.m2.status).toBe("offline");
  });

  it("a clip about to be heard never looks finished in between", async () => {
    const blob = new Blob(["a"]);
    const { store } = setup({ m1: blob }, new Map([[blob, "H1"]]));
    const seen: string[] = [];
    store.subscribe((state) => { seen.push(state.entries.m1?.status ?? ""); });
    expect((await store.getState().refresh(media("m1"), { willTranscribe: true })).status).toBe("none");
    await store.getState().transcribe(media("m1"));
    expect(seen).toContain("queued");
    expect(seen).not.toContain("none");
    expect(store.getState().entries.m1.status).toBe("ready");
  });

  it("ignores a corrupt stored value", async () => {
    const blob = new Blob(["a"]);
    const backend = new MemoryTranscriptBackend();
    await backend.put("H1", { version: 1, mediaHash: "H1", cues: "nope" });
    const { store } = setup({ m1: blob }, new Map([[blob, "H1"]]), backend);
    expect((await store.getState().refresh(media("m1"))).status).toBe("none");
  });

  it("reports a failed transcription and keeps nothing", async () => {
    const blob = new Blob(["a"]);
    const ctx = setup({ m1: blob }, new Map([[blob, "H1"]]));
    ctx.deps.transcribe = async () => {
      throw new Error("model failed");
    };
    const store = createSourceTranscriptStore(ctx.deps);
    const entry = await store.getState().transcribe(media("m1"));
    expect(entry).toMatchObject({ status: "error", error: "model failed" });
    expect(ctx.backend.values.size).toBe(0);
  });

  it("adopts imported cues and removes them again", async () => {
    const blob = new Blob(["a"]);
    const ctx = setup({ m1: blob }, new Map([[blob, "H1"]]));
    await ctx.store.getState().adopt(media("m1"), cues, "import");
    expect(ctx.store.getState().entries.m1.record?.engine).toBe("import");
    await ctx.store.getState().remove(media("m1"));
    expect(ctx.backend.values.size).toBe(0);
    expect(ctx.store.getState().entries.m1.status).toBe("none");
  });

  it("runs clips one at a time: the others wait, then go in order", async () => {
    const a = new Blob(["a"]);
    const b = new Blob(["b"]);
    const ctx = setup({ m1: a, m2: b }, new Map([[a, "H1"], [b, "H2"]]));
    const gates: Array<() => void> = [];
    const order: string[] = [];
    ctx.deps.transcribe = (m) =>
      new Promise((resolve) => {
        order.push(m.id);
        gates.push(() => resolve({ cues, engine: "whisper.cpp", engineLabel: "whisper.cpp 1.9.6 on this computer", seconds: 3 }));
      });
    const store = createSourceTranscriptStore(ctx.deps);
    const first = store.getState().transcribe(media("m1"));
    const second = store.getState().transcribe(media("m2"));
    await vi.waitFor(() => expect(store.getState().entries.m1.status).toBe("transcribing"));
    expect(store.getState().entries.m2).toMatchObject({ status: "queued", message: "Waiting" });
    expect(order).toEqual(["m1"]);
    gates[0]();
    expect((await first).status).toBe("ready");
    await vi.waitFor(() => expect(order).toEqual(["m1", "m2"]));
    gates[1]();
    const done = await second;
    expect(done.status).toBe("ready");
    expect(done.record?.engine).toBe("whisper.cpp");
    expect(done.done).toBe("Transcribed with whisper.cpp 1.9.6 on this computer in 3 s.");
  });

  it("retries one failed clip by itself and leaves the others alone", async () => {
    const a = new Blob(["a"]);
    const b = new Blob(["b"]);
    const ctx = setup({ m1: a, m2: b }, new Map([[a, "H1"], [b, "H2"]]));
    let failM1 = true;
    const calls: string[] = [];
    ctx.deps.transcribe = async (m) => {
      calls.push(m.id);
      if (m.id === "m1" && failM1) throw new Error("This clip has no sound, so there is nothing to transcribe.");
      return { cues, engine: "whisper-words", engineLabel: "Whisper in this browser", seconds: 1 };
    };
    const store = createSourceTranscriptStore(ctx.deps);
    const [bad, good] = await Promise.all([store.getState().transcribe(media("m1")), store.getState().transcribe(media("m2"))]);
    expect(bad).toMatchObject({ status: "error", error: "This clip has no sound, so there is nothing to transcribe." });
    expect(good.status).toBe("ready");
    const goodRecord = store.getState().entries.m2.record;

    failM1 = false;
    const retried = await store.getState().transcribe(media("m1"));
    expect(retried.status).toBe("ready");
    expect(retried.error).toBeUndefined();
    expect(calls).toEqual(["m1", "m2", "m1"]);
    // The clip that worked was not transcribed again or changed.
    expect(store.getState().entries.m2.record).toBe(goodRecord);
    expect(store.getState().entries.m2.status).toBe("ready");
  });

  it("puts failures in the words it is given", async () => {
    const blob = new Blob(["a"]);
    const ctx = setup({ m1: blob }, new Map([[blob, "H1"]]));
    ctx.deps.transcribe = async () => {
      throw new RangeError("Array buffer allocation failed");
    };
    ctx.deps.describeError = () => "Too long for the browser.";
    const entry = await createSourceTranscriptStore(ctx.deps).getState().transcribe(media("m1"));
    expect(entry).toMatchObject({ status: "error", error: "Too long for the browser." });
  });
});
