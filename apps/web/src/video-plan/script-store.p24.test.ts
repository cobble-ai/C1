import { beforeEach, describe, expect, it } from "vitest";
import { useScriptUi } from "./script-store";

/** Prompt 24: one live set of choices, and answered ones remember the message that carried the answer. */
describe("answered choices", () => {
  beforeEach(() => useScriptUi.setState({ choices: [], offers: [], pastQuestions: [], question: null, asked: {} }));

  it("only the newest choice is live: an older one never answered is replaced, an answered one stays", () => {
    const ui = useScriptUi.getState();
    const first = ui.addChoice({ projectId: "p", question: "Which hook?", options: ["A", "B"], runId: "run-1" });
    ui.answerChoice(first.id, "A");
    const second = ui.addChoice({ projectId: "p", question: "Want a storyboard?", options: ["Yes", "No"], runId: "run-2" });
    const third = useScriptUi.getState().addChoice({ projectId: "p", question: "Want a storyboard or a Film view?", options: ["Storyboard", "Film view"], runId: "run-3" });
    const byId = (id: string) => useScriptUi.getState().choices.find((c) => c.id === id)!;
    expect(byId(first.id)).toMatchObject({ answered: "A" });
    expect(byId(first.id).replaced).toBeUndefined();
    expect(byId(second.id).replaced).toBe(true);
    expect(byId(third.id).replaced).toBeUndefined();
  });

  it("a new set of angle cards replaces an open one; its answer notes the message that carried it", () => {
    const ui = useScriptUi.getState();
    const one = ui.addOffer({ projectId: "p", kind: "angles", cards: [{ title: "Straight", why: "" }], runId: "run-1" });
    const two = useScriptUi.getState().addOffer({ projectId: "p", kind: "angles", cards: [{ title: "Call-out", why: "" }], runId: "run-2" });
    expect(useScriptUi.getState().offers.find((o) => o.id === one.id)!.picked).toBe("replaced");
    useScriptUi.getState().pickOffer(two.id, 0);
    useScriptUi.getState().noteAnswers("p", "run-3");
    const state = useScriptUi.getState();
    expect(state.offers.find((o) => o.id === two.id)!.answerRun).toBe("run-3");
    // A replaced set is not an answer.
    expect(state.offers.find((o) => o.id === one.id)!.answerRun).toBeUndefined();
  });

  it("an answered tiny question is kept for its block, with the message that carried it", () => {
    const q = useScriptUi.getState().askQuestion({ projectId: "p", question: "What did Carl say?", options: ["Too slow", "Broken"], runId: "run-1" });
    useScriptUi.getState().answerQuestion(q.id, "Too slow");
    useScriptUi.getState().noteAnswers("p", "run-2");
    expect(useScriptUi.getState().pastQuestions).toMatchObject([{ id: q.id, answered: "Too slow", runId: "run-1", answerRun: "run-2" }]);
  });
});
