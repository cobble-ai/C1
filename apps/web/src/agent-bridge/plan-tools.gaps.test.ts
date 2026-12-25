import { beforeEach, describe, expect, it } from "vitest";
import { useProjectStore } from "../stores/project-store";
import { planState } from "../video-plan/plan-commands";
import { useScriptUi } from "../video-plan/script-store";
import { describePlan, handlePlanTool, videoNote } from "./plan-tools";

/** Prompt 17: gaps in the line tools, and ask_tiny_question (one at a time, at most 3 before the first draft). */
const call = (tool: string, args: Record<string, unknown> = {}) => handlePlanTool(tool, args);

beforeEach(async () => {
  useProjectStore.setState({ hasOpenProject: true });
  const state = planState();
  if (state) await useProjectStore.getState().undo().catch(() => undefined);
  useScriptUi.setState({ question: null, asked: {}, choices: [] });
});

describe("gaps through the line tools", () => {
  it("plan_set keeps a gap the agent listed, and plan_read shows it with its question", async () => {
    const result = await call("plan_set", {
      lines: [
        { role: "hook", text: "I lost [how many?] users in my first week", gaps: [{ label: "how many?", question: "How many people got lost?", options: ["A few", "About half", "Most"] }] },
        { role: "end", text: "Follow for part two", gaps: [{ label: "not in the text?" }] },
      ],
    });
    expect(result.isError).toBeFalsy();
    const lines = planState()!.plan.lines;
    expect(lines[0].gaps).toEqual([{ id: `${lines[0].id}-gap-1`, label: "how many?", question: "How many people got lost?", options: ["A few", "About half", "Most"] }]);
    // A gap whose label is not in the words is dropped.
    expect(lines[1].gaps).toBeUndefined();
    expect(describePlan(planState())).toContain("open gaps: [how many?]");
    expect(describePlan(planState())).toContain("asks “How many people got lost?”");
  });

  it("plan_edit_line drops the gap entry once its token is gone from the words", async () => {
    await call("plan_set", { lines: [{ role: "hook", text: "I lost [how many?] users", gaps: [{ label: "how many?" }] }] });
    const id = planState()!.plan.lines[0].id;
    const edited = await call("plan_edit_line", { lineId: id, text: "I lost most of my users" });
    expect(edited.isError).toBeFalsy();
    expect(planState()!.plan.lines[0].gaps).toBeUndefined();
  });
});

describe("ask_tiny_question", () => {
  it("puts one question on screen, refuses a second while it waits, and links it to a gap", async () => {
    await call("plan_set", { lines: [{ role: "hook", text: "It felt [how did it feel?] to quit", gaps: [{ label: "how did it feel?" }] }] });
    const lineId = planState()!.plan.lines[0].id;
    const first = await call("ask_tiny_question", { question: "Did leaving your job feel good?", options: ["Yes", "Mixed", "No"], lineId, gapId: "how did it feel?" });
    expect(first.isError).toBeFalsy();
    expect(useScriptUi.getState().question).toMatchObject({ question: "Did leaving your job feel good?", lineId, gapId: `${lineId}-gap-1` });
    const second = await call("ask_tiny_question", { question: "When did you quit?", options: ["2024", "2025"] });
    expect(second.isError).toBe(true);
    expect(second.text).toContain("one at a time");
    useScriptUi.getState().answerQuestion(useScriptUi.getState().question!.id, "Mixed");
    expect((await call("ask_tiny_question", { question: "When did you quit?", options: ["2024", "2025"] })).isError).toBeFalsy();
  });

  it("is tiny: a few words and 2 or 3 short answers", async () => {
    expect((await call("ask_tiny_question", { question: "Tell me everything about how your launch went and what you learned", options: ["A", "B"] })).text).toContain("at most 10");
    expect((await call("ask_tiny_question", { question: "How many?", options: ["A few"] })).text).toContain("2 or 3");
    expect((await call("ask_tiny_question", { question: "How many?", options: ["A few", "Quite a lot of them, more than I expected"] })).text).toContain("long for an answer chip");
  });

  it("an answer that only says to type or skip is not shown: the question always has those two", async () => {
    await call("ask_tiny_question", { question: "Which one made you laugh?", options: ["I'll type it", "The logo one", "Skip"] });
    expect(useScriptUi.getState().question?.options).toEqual(["The logo one"]);
  });
  it("stops at 3 questions before the first draft", async () => {
    const project = useProjectStore.getState().project.id;
    useScriptUi.setState({ asked: { [project]: 3 } });
    useProjectStore.setState((s) => ({ project: { ...s.project, videoPlan: undefined } }));
    expect(planState()?.plan.lines.length ?? 0).toBe(0);
    const result = await call("ask_tiny_question", { question: "How many?", options: ["A few", "Most"] });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Write the first draft now");
  });
});

describe("a plan change after the cut is made", () => {
  const cut = { plan: { lines: [] }, built: { builtAt: 1 } } as never;
  it("says the video is still the same, and which tool puts the change in", () => {
    const said = videoNote("plan_insert_line", { text: "Done." }, cut).text;
    expect(said).toContain("Only the plan changed. The video is still the same");
    expect(said).toContain("build_cut_for_line");
    expect(videoNote("plan_remove_line", { text: "Done." }, cut).text).toContain("edit_delete");
    expect(videoNote("plan_reorder", { text: "Done." }, cut).text).toContain("edit_reorder");
  });
  it("says nothing before a cut is made, after a refusal, or when the plan was only read", () => {
    expect(videoNote("plan_edit_line", { text: "Done." }, { plan: { lines: [] } } as never).text).toBe("Done.");
    expect(videoNote("plan_edit_line", { text: "Not done.", isError: true }, cut).text).toBe("Not done.");
    expect(videoNote("plan_read", { text: "The plan" }, cut).text).toBe("The plan");
  });
});
