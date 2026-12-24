import { beforeEach, describe, expect, it } from "vitest";
import { afterTheCut, MAX_ASKS, openAsks, standingAsksContext, useStandingAsks } from "./standing-asks";

describe("standing asks (prompt 24)", () => {
  beforeEach(() => { localStorage.clear(); useStandingAsks.setState({ byProject: {} }); });

  it("keeps an ask until its stage, then says to do it now without asking, until it is marked done", () => {
    const ask = useStandingAsks.getState().add("p1", "storyboards in a view", "shots");
    if (typeof ask === "string") throw new Error(ask);
    expect(openAsks("p1", "angle")).toEqual({ waiting: [ask], due: [] });
    expect(standingAsksContext("p1", "script")).toMatch(/for later: “storyboards in a view” at shots. Don't ask/);
    const due = standingAsksContext("p1", "shots");
    expect(due).toMatch(/do now: “storyboards in a view”/);
    expect(due).toMatch(/without asking whether they still want it/);
    expect(useStandingAsks.getState().done("p1", ask.id)).toBe(true);
    expect(standingAsksContext("p1", "shots")).toBe("");
    expect(useStandingAsks.getState().done("p1", ask.id)).toBe(false);
  });

  it("does not keep the same ask twice, keeps a few at most, and keeps each project's apart", () => {
    const a = useStandingAsks.getState().add("p1", "Storyboards in a view", "shots");
    const b = useStandingAsks.getState().add("p1", "storyboards  in a view", "shots");
    expect(b).toEqual(a);
    for (let i = 1; i < MAX_ASKS; i += 1) useStandingAsks.getState().add("p1", `ask ${i}`, "script");
    expect(useStandingAsks.getState().add("p1", "one more", "shots")).toMatch(/already 5 open asks/);
    expect(openAsks("p2", "shots").due).toEqual([]);
    expect(useStandingAsks.getState().add("p1", "  ", "shots")).toMatch(/few words/);
  });

  it("a check asked for before there is a cut waits for the cut, then is done without asking (prompt 25)", () => {
    expect(afterTheCut("p1")).toMatch(/Offer once/);
    const ask = useStandingAsks.getState().add("p1", "check it when it's done", "cut");
    if (typeof ask === "string") throw new Error(ask);
    // Every plan stage is past, and there is still no cut.
    expect(openAsks("p1", "shots")).toEqual({ waiting: [ask], due: [] });
    expect(standingAsksContext("p1", "shots", true)).toMatch(/do now: “check it when it's done”/);
    expect(afterTheCut("p1")).toMatch(/Do each now without asking/);
    expect(afterTheCut("p1")).not.toMatch(/Offer/);
    useStandingAsks.getState().done("p1", ask.id);
    expect(afterTheCut("p1")).toMatch(/Offer once/);
  });
});
