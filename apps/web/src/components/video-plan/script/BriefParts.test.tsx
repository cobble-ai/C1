import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Prompt 18: the stage strip, the brief (edit, the rewrite question), and the skip paths, as the person uses them. */
vi.mock("../../../video-plan/script-context", async (actual) => ({ ...(await actual<object>()), agentReady: () => true }));
vi.mock("../../../services/projects", () => ({ listProjects: async () => [] }));
vi.mock("../../../services/auto-save", () => ({ autoSaveManager: { latestRecord: async () => null } }));

const { nextBrief } = await import("@openreel/core");
const { useProjectStore } = await import("../../../stores/project-store");
const { usePanel } = await import("../../../agent-bridge/agent-panel");
const { planState } = await import("../../../video-plan/plan-commands");
const { useScriptUi } = await import("../../../video-plan/script-store");
const brief = await import("../../../video-plan/brief");
const { BriefBlock, OfferCard, StageStrip } = await import("./BriefParts");
const { handlePlanTool } = await import("../../../agent-bridge/plan-tools");

const sent: string[] = [];
const person = (text: string) => ({ text, by: "person" as const });
const id = () => useProjectStore.getState().project.id;
const DRAFT = { lines: [{ role: "hook", text: "This guy just messaged me." }, { role: "end", text: "Come build with me." }] };

beforeEach(() => {
  sent.length = 0;
  useProjectStore.setState((s) => ({ hasOpenProject: true, project: { ...s.project, videoPlan: undefined } }));
  useScriptUi.setState({ question: null, asked: {}, choices: [], offers: [], justWrite: {}, rewriteAsk: null });
  usePanel.setState({ send: ((prompt: string) => { sent.push(prompt); return true; }) as never, running: (() => undefined) as never, cards: [] });
});
afterEach(cleanup);

describe("the stage strip", () => {
  it("highlights the current stage, ticks done ones and lets them be clicked, and offers Just write it while choosing", () => {
    render(<StageStrip brief={nextBrief(undefined, { story: person("x"), angle: person("Call Carl out") }, 0)} />);
    expect(screen.getByTestId("stage-format").getAttribute("aria-current")).toBe("step");
    expect(screen.getByTestId("stage-angle").hasAttribute("data-done")).toBe(true);
    expect((screen.getByTestId("stage-angle") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("stage-script") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("stage-shots") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("just-write-it")).toBeTruthy();
  });

  it("has no Just write it once the script is being written", () => {
    render(<StageStrip brief={nextBrief(undefined, { angle: person("A"), format: person("F"), hook: person("H") }, 0)} />);
    expect(screen.getByTestId("stage-script").getAttribute("aria-current")).toBe("step");
    expect(screen.queryByTestId("just-write-it")).toBeNull();
  });

  it("clicking a done stage goes back to it and opens its last cards again", async () => {
    await brief.saveBrief({ story: person("x") });
    await handlePlanTool("offer_angles", { cards: [{ title: "Fix the app, straight up", why: "a" }, { title: "Call Carl out, then demo", why: "b" }] });
    await brief.pickAngle(useScriptUi.getState().offers[0], 1);
    expect(planState()!.plan.brief).toMatchObject({ stage: "format", angle: { text: "Call Carl out, then demo", by: "person" } });
    expect(sent.at(-1)).toBe("Angle 2: Call Carl out, then demo");
    await brief.goToStage("angle");
    expect(planState()!.plan.brief?.stage).toBe("angle");
    expect(useScriptUi.getState().offers[0].picked).toBeUndefined();
  });
});

describe("the start and the skip paths", () => {
  it("what happened becomes the story, at Angle", async () => {
    expect(await brief.tellStory("cheesy carl messaged me saying my app makes boring edits")).toBe(true);
    expect(planState()!.plan.brief).toMatchObject({ stage: "angle", story: { text: "cheesy carl messaged me saying my app makes boring edits", by: "person" } });
    expect(sent).toEqual(["cheesy carl messaged me saying my app makes boring edits"]);
  });

  it("I already have an idea: the idea is the angle, and it starts at Format & hook", async () => {
    await brief.startWithIdea("Prove Carl wrong in public");
    expect(planState()!.plan.brief).toMatchObject({ stage: "format", angle: { text: "Prove Carl wrong in public", by: "person" } });
    expect(sent[0]).toBe("I already have an idea: Prove Carl wrong in public");
  });

  it("just write it typed first: the rest is the story, and Claude fills the brief", async () => {
    await brief.tellStory("Just write it: cheesy carl said my edits are boring");
    expect(planState()!.plan.brief?.story?.text).toBe("cheesy carl said my edits are boring");
    expect(useScriptUi.getState().justWrite[id()]).toBe(true);
  });

  it("the Just write it chip closes open cards and tells the agent", async () => {
    await brief.saveBrief({ story: person("x") });
    await handlePlanTool("offer_angles", { cards: [{ title: "One way", why: "a" }, { title: "Another thing", why: "b" }] });
    await brief.justWriteIt();
    expect(useScriptUi.getState().offers[0].picked).toBe("typed");
    expect(sent.at(-1)).toBe("Just write it");
  });
});

describe("the brief in the dock", () => {
  it("shows each line, labels Claude's picks, and edits a line in place", async () => {
    await brief.saveBrief({ story: person("carl messaged me"), angle: { text: "Prove Carl wrong", by: "claude" } });
    const { rerender } = render(<BriefBlock brief={planState()!.plan.brief!} />);
    expect(screen.getByTestId("brief-angle").getAttribute("data-by")).toBe("claude");
    expect(screen.getAllByTestId("claudes-pick")).toHaveLength(1);
    expect(screen.getByTestId("brief-text-format").textContent).toContain("Not chosen yet");
    fireEvent.click(screen.getByTestId("brief-text-format"));
    const box = screen.getByTestId("brief-edit-format");
    fireEvent.change(box, { target: { value: "Storytime" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await vi.waitFor(() => expect(planState()!.plan.brief?.format).toEqual({ text: "Storytime", by: "person" }));
    rerender(<BriefBlock brief={planState()!.plan.brief!} />);
    expect(screen.getByTestId("brief-text-format").textContent).toContain("Storytime");
  });

  it("changing the format under a draft asks first: Keep my lines saves it without a rewrite", async () => {
    await brief.saveBrief({ angle: person("A"), format: person("Storytime"), hook: person(DRAFT.lines[0].text) });
    await handlePlanTool("plan_set", DRAFT);
    await brief.editBriefLine("format", "Time-lapse build-along");
    expect(useScriptUi.getState().rewriteAsk).toMatchObject({ field: "format", text: "Time-lapse build-along" });
    expect(planState()!.plan.brief?.format?.text).toBe("Storytime");
    render(<BriefBlock brief={planState()!.plan.brief!} />);
    expect(screen.getByTestId("rewrite-ask").textContent).toContain("Rewrite the script for the new format?");
    fireEvent.click(screen.getByTestId("rewrite-keep"));
    await vi.waitFor(() => expect(planState()!.plan.brief?.format?.text).toBe("Time-lapse build-along"));
    expect(useScriptUi.getState().rewriteAsk).toBeNull();
    expect(planState()!.plan.lines.map((l) => l.text)).toEqual(DRAFT.lines.map((l) => l.text));
    await vi.waitFor(() => expect(sent.at(-1) ?? "").toContain("Keep my lines"));
  });

  it("Rewrite asks the agent for a new draft", async () => {
    await brief.saveBrief({ angle: person("A"), format: person("Storytime"), hook: person(DRAFT.lines[0].text) });
    await handlePlanTool("plan_set", DRAFT);
    await brief.editBriefLine("angle", "The funny side of the fix");
    await brief.answerRewrite(true);
    expect(planState()!.plan.brief?.angle?.text).toBe("The funny side of the fix");
    expect(sent.at(-1)).toMatch(/^New angle: The funny side of the fix\. Rewrite the script for it/);
  });

  it("before any draft, a change saves straight away with no question", async () => {
    await brief.saveBrief({ angle: person("A") });
    await brief.editBriefLine("angle", "B");
    expect(useScriptUi.getState().rewriteAsk).toBeNull();
    expect(planState()!.plan.brief?.angle?.text).toBe("B");
  });
});

describe("the format cards", () => {
  it("show an honest source and the hook can be edited before picking", async () => {
    await brief.saveBrief({ angle: person("Call Carl out") });
    await handlePlanTool("offer_formats", { cards: [{ format: "Time-lapse build-along", hook: "This guy just messaged me. Come build with me.", length: "about 30 s", source: "common" }, { format: "Storytime", hook: "4 days ago I launched my startup and…", length: "about 45 s", source: "common" }] });
    const offer = useScriptUi.getState().offers[0];
    render(<ul><OfferCard offer={offer} /></ul>);
    expect(screen.getAllByTestId("format-source").map((el) => el.textContent)).toEqual(["a common format", "a common format"]);
    const hook = screen.getAllByTestId("format-hook")[1];
    fireEvent.change(hook, { target: { value: "4 days ago I launched. Then Carl messaged me." } });
    fireEvent.click(screen.getAllByTestId("format-pick")[1]);
    await vi.waitFor(() => expect(planState()!.plan.brief?.hook?.text).toBe("4 days ago I launched. Then Carl messaged me."));
    expect(planState()!.plan.brief).toMatchObject({ stage: "script", format: { text: "Storytime", by: "person" } });
    await vi.waitFor(() => expect(sent.at(-1)).toBe("Format: Storytime. Hook (I changed it): “4 days ago I launched. Then Carl messaged me.”"));
  });
});
