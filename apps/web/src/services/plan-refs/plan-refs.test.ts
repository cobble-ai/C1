import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanLine } from "@openreel/core";

/** Prompt 20, part 6: media added while planning is information for Claude, never clips; and Ready to edit. */
vi.mock("../projects", () => ({ listProjects: async () => [] }));
vi.mock("../auto-save", () => ({ autoSaveManager: { latestRecord: async () => null } }));
const imported = vi.hoisted(() => ({ files: [] as File[] }));
vi.mock("../import-request", () => ({ requestMediaImport: async (files: File[]) => { imported.files.push(...files); } }));

const { useProjectStore } = await import("../../stores/project-store");
const { usePlanRefs, resetPlanRefs, attachmentOf } = await import("../../stores/plan-refs-store");
const { addPlanFiles, planRefsSettled, readReference, referencesContext, isPlanMedia } = await import("./plan-refs");
const { handleTool } = await import("../../agent-bridge/session");
const { readyToEditState } = await import("../../video-plan/ready-to-edit");

const deps = {
  imageJpeg: async (_file: File, max: number) => `jpeg${max}`,
  duration: async () => 12.4,
  grab: async (_file: File, times: readonly number[]) => times.map((time) => ({ time, data: `frame${time}` })),
  transcribe: async () => [{ text: "The", start: 0.4, end: 0.6 }, { text: "export", start: 0.6, end: 1 }, { text: "broke.", start: 1, end: 1.4 }],
};
const png = () => new File(["p"], "bug.png", { type: "image/png" });
const mp4 = () => new File(["v"], "demo.mp4", { type: "video/mp4" });
const line = (id: string, text: string, gaps?: PlanLine["gaps"]): PlanLine => ({ id, text, ...(gaps ? { gaps } : {}) }) as PlanLine;

beforeEach(() => {
  resetPlanRefs();
  imported.files = [];
});

describe("files added while planning", () => {
  it("become references: an image as the image, a video as length, frames and a transcript", async () => {
    const [image, video] = addPlanFiles([png(), mp4()], "p1", deps);
    expect(image.kind).toBe("image");
    expect(video.kind).toBe("video");
    await planRefsSettled();
    const refs = usePlanRefs.getState().refs;
    expect(refs.map((ref) => ref.status)).toEqual(["ready", "ready"]);
    expect(refs[0].frames).toEqual([{ time: 0, data: "jpeg1280" }]);
    expect(refs[1].seconds).toBe(12.4);
    expect(refs[1].frames.length).toBeGreaterThan(2);
    expect(refs[1].frames.length).toBeLessThanOrEqual(8);
    expect(refs[1].transcript).toBe("0.4 s: The export broke.");
  });

  it("only takes images and videos", () => {
    expect(isPlanMedia(png())).toBe(true);
    expect(isPlanMedia(mp4())).toBe(true);
    expect(isPlanMedia(new File(["a"], "song.mp3", { type: "audio/mpeg" }))).toBe(false);
    expect(addPlanFiles([new File(["a"], "notes.pdf", { type: "application/pdf" })], "p1", deps)).toEqual([]);
  });

  it("read_reference gives the agent the image, or frames and the transcript, and says it is not footage", async () => {
    addPlanFiles([png(), mp4()], "p1", deps);
    await planRefsSettled();
    const image = readReference({ id: "ref-1" });
    expect(image.images).toEqual([{ mimeType: "image/jpeg", data: "jpeg1280" }]);
    expect(image.text).toMatch(/not footage/);
    const video = await handleTool("read_reference", { id: "ref-2" });
    expect(video.images?.length).toBeGreaterThan(2);
    expect(video.text).toMatch(/12\.4 s/);
    expect(video.text).toMatch(/0\.4 s: The export broke\./);
    expect(readReference({ id: "ref-9" }).isError).toBe(true);
  });

  it("the message tells the agent they are references, never clips", () => {
    const [ref] = addPlanFiles([png()], "p1", deps);
    const words = referencesContext([attachmentOf(ref)]);
    expect(words).toMatch(/ref-1 "bug\.png" \(image\)/);
    expect(words).toMatch(/references, not footage/);
    expect(words).toMatch(/Never treat them as clips/);
    expect(referencesContext([])).toBe("");
  });

  it("never reach the project's media, the clips or the cut", async () => {
    const before = useProjectStore.getState().project;
    const media = before.mediaLibrary.items.length;
    const clips = before.timeline.tracks.reduce((n, track) => n + track.clips.length, 0);
    addPlanFiles([png(), mp4()], before.id, deps);
    await planRefsSettled();
    const after = useProjectStore.getState().project;
    expect(after.mediaLibrary.items.length).toBe(media);
    expect(after.timeline.tracks.reduce((n, track) => n + track.clips.length, 0)).toBe(clips);
    expect(imported.files).toEqual([]);
  });

  it("have no path to media import in their code (store, service, box, start, chat)", () => {
    const files = [
      "../../stores/plan-refs-store.ts",
      "./plan-refs.ts",
      "../../components/video-plan/script/PlanBox.tsx",
      "../../components/video-plan/script/ScriptStart.tsx",
      "../../components/video-plan/script/ScriptChat.tsx",
    ];
    for (const file of files) {
      const code = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
      expect(code, file).not.toMatch(/requestMediaImport|import-request|importMedia|addMediaItem|media-slice|insert_clips|edit_add_clip/);
    }
  });
});

describe("Ready to edit", () => {
  it("has three states: no plan, gaps left, ready", () => {
    expect(readyToEditState([])).toEqual({ state: "no-plan" });
    expect(readyToEditState([line("a", "  ")])).toEqual({ state: "no-plan" });
    expect(readyToEditState([line("a", "Hook"), line("b", "")])).toEqual({ state: "gaps", gaps: 1 });
    expect(readyToEditState([line("a", "We grew [how many?] users", [{ id: "g1", label: "how many?" }] as PlanLine["gaps"])])).toEqual({ state: "gaps", gaps: 1 });
    expect(readyToEditState([line("a", "Hook"), line("b", "Payoff")])).toEqual({ state: "ready" });
  });
});
