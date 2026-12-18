import { afterEach, describe, expect, it, vi } from "vitest";

const importMedia = vi.fn(async (_file: File) => ({ success: true }));
vi.mock("../stores/project-store", () => ({ useProjectStore: { getState: () => ({ importMedia }) } }));

const { onImportRequest, requestMediaImport } = await import("./import-request");

const file = (name: string) => new File(["x"], name, { type: "video/mp4" });

describe("import request", () => {
  afterEach(() => { importMedia.mockClear(); });

  it("hands the files to the Media panel when it is open", async () => {
    const taken: string[][] = [];
    const stop = onImportRequest((files) => taken.push(files.map((item) => item.name)));
    await requestMediaImport([file("a.mp4"), file("b.mp4")]);
    stop();
    expect(taken).toEqual([["a.mp4", "b.mp4"]]);
    expect(importMedia).not.toHaveBeenCalled();
  });

  it("imports each file itself when no panel takes them", async () => {
    await requestMediaImport([file("a.mp4"), file("b.mp4")]);
    expect(importMedia.mock.calls.map(([item]) => item.name)).toEqual(["a.mp4", "b.mp4"]);
  });

  it("does nothing for no files, and only one panel takes a request", async () => {
    await requestMediaImport([]);
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = onImportRequest(first);
    const stopSecond = onImportRequest(second);
    await requestMediaImport([file("c.mp4")]);
    stopFirst();
    stopSecond();
    expect(first.mock.calls.length + second.mock.calls.length).toBe(1);
    expect(importMedia).not.toHaveBeenCalled();
  });
});
