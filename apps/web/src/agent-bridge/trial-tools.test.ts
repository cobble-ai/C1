import { beforeEach, describe, expect, it, vi } from "vitest";

const made: Array<{ name: string; brief: string }> = [];
const exported: Array<{ ids: string[]; options: { names?: string[]; notes?: { name: string; text: string } } }> = [];

vi.mock("./version-timeline", () => ({
  addVersions: (specs: Array<{ name: string; brief: string }>) => {
    made.push(...specs);
    return specs.map((_, i) => `v${i + 2}`);
  },
}));
vi.mock("./export-mp4", () => ({
  exportVersionsAsVideo: async (ids: string[], options: { names?: string[]; notes?: { name: string; text: string } }) => {
    exported.push({ ids, options });
    return [...(options.names ?? []).map((name) => ({ name })), { name: options.notes?.name }];
  },
}));
vi.mock("../stores/project-store", () => ({ useProjectStore: { getState: () => ({ project: { id: "p1" } }) } }));

import { handleTrialTool } from "./trial-tools";
import { useTrialStore } from "../stores/trial-store";
import { useStyleStore } from "../stores/style-store";

const matrix = {
  name: "Week 3",
  variables: [
    { variable: "hook", options: [{ label: "Question" }, { label: "Bold claim" }, { label: "Number" }] },
    { variable: "length", options: [{ label: "20 s" }, { label: "40 s" }] },
  ],
};

describe("trial tools", () => {
  beforeEach(() => {
    made.length = 0;
    exported.length = 0;
    useTrialStore.setState({ sets: [] });
    useStyleStore.setState({ styles: [], activeId: null });
  });

  it("makes 6 versions from 3 hooks × 2 lengths, each changing only those", async () => {
    const reply = await handleTrialTool("create_trial_set", matrix);
    expect(reply.isError).toBeFalsy();
    expect(made.map((spec) => spec.brief)).toEqual([
      "Hook: Question; Length: 20 s",
      "Hook: Question; Length: 40 s",
      "Hook: Bold claim; Length: 20 s",
      "Hook: Bold claim; Length: 40 s",
      "Hook: Number; Length: 20 s",
      "Hook: Number; Length: 40 s",
    ]);
    expect(reply.text).toMatch(/3 hooks × 2 lengths, 6 versions/);
    expect(useTrialStore.getState().sets[0].cells.map((cell) => cell.versionId)).toEqual(["v2", "v3", "v4", "v5", "v6", "v7"]);
  });

  it("refuses a matrix of more than 8", async () => {
    const reply = await handleTrialTool("create_trial_set", { variables: [...matrix.variables, { variable: "pace", options: [{ label: "1×" }, { label: "1.2×" }] }] });
    expect(reply.isError).toBe(true);
    expect(reply.text).toMatch(/12 versions; the most is 8/);
    expect(made).toHaveLength(0);
  });

  it("exports clear file names and trial-set.csv", async () => {
    await handleTrialTool("create_trial_set", matrix);
    const reply = await handleTrialTool("export_trial_set", {});
    expect(reply.isError).toBeFalsy();
    const [{ ids, options }] = exported;
    expect(ids).toHaveLength(6);
    expect(options.names?.[0]).toBe("week-3-01-question-20-s.mp4");
    expect(options.notes?.name).toBe("trial-set.csv");
    expect(options.notes?.text.split("\r\n")[1]).toBe("week-3-01-question-20-s.mp4,v2,Question · 20 s,Question,20 s,Hook: Question; Length: 20 s");
  });

  it("takes results typed or pasted, names the winner, and saves only a clear one to the style", async () => {
    await handleTrialTool("create_trial_set", { name: "Hooks", variables: [matrix.variables[0]] });
    await handleTrialTool("record_trial_results", { versionId: "v2", pasted: "Views\n5,200\nAverage watch time\n7 sec\nShares 40\nSaves 61" });
    await handleTrialTool("record_trial_results", { index: 2, views: 5100, avgWatchSeconds: 4.2, shares: 20, saves: 30 });
    let reply = await handleTrialTool("read_trial_results", {});
    expect(reply.text).toMatch(/No winner for hook yet: no results for Number/);
    reply = await handleTrialTool("save_trial_winners", {});
    expect(reply.isError).toBe(true);
    reply = await handleTrialTool("record_trial_results", { versionId: "v4", views: 4900, avgWatchSeconds: 5, shares: 20, saves: 20 });
    expect(reply.text).toMatch(/Question won on hook: 7\.0 s average watch time against 5\.0 s for Number/);
    reply = await handleTrialTool("save_trial_winners", {});
    expect(reply.text).toBe("Done. In “My style” now: Hook: Question beat Number, 1 of 1 test.");
    expect((await handleTrialTool("save_trial_winners", {})).isError).toBe(true);
  });

  it("warns on small numbers and suggests running it again", async () => {
    await handleTrialTool("create_trial_set", { variables: [{ variable: "hook", options: [{ label: "Question" }, { label: "Bold claim" }] }] });
    await handleTrialTool("record_trial_results", { index: 1, views: 300, avgWatchSeconds: 6, shares: 1, saves: 1 });
    const reply = await handleTrialTool("record_trial_results", { index: 2, views: 280, avgWatchSeconds: 4, shares: 1, saves: 0 });
    expect(reply.text).toMatch(/Warning: Too few views to trust/);
    expect((await handleTrialTool("suggest_next_test", {})).text).toMatch(/^Test hook next\. Run hook again/);
  });
});
