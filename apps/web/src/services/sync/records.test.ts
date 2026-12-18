import { describe, expect, it } from "vitest";
import { markLocalChanges, pendingRecords, remoteWins, shadowOf, stableJson, type LocalItems } from "./records";

const empty = (): LocalItems => ({ style: [], trial: [], inspiration: [] });

describe("sync records", () => {
  it("stable JSON ignores key order and undefined", () => {
    expect(stableJson({ b: 1, a: { d: 2, c: undefined } })).toBe(stableJson({ a: { d: 2 }, b: 1 }));
  });

  it("marks new, changed and removed items, and leaves unchanged ones", () => {
    const items = empty();
    items.style.push({ id: "s1", name: "One", updatedAt: 50 });
    items.trial.push({ id: "t1", name: "Hooks" });
    const first = markLocalChanges(items, {}, 1000);
    expect(Object.keys(first).sort()).toEqual(["style:s1", "trial:t1"]);
    // A style keeps its own edit time; the others are stamped now.
    expect(first["style:s1"]).toMatchObject({ pending: true, updatedAt: 50 });
    expect(first["trial:t1"]).toMatchObject({ pending: true, updatedAt: 1000 });

    const settled = Object.fromEntries(Object.entries(first).map(([k, v]) => [k, { json: v.json, updatedAt: v.updatedAt }]));
    expect(markLocalChanges(items, settled, 2000)).toBe(settled);

    items.style = [];
    items.trial[0] = { ...items.trial[0], name: "Hooks, renamed" };
    const next = markLocalChanges(items, settled, 900);
    // Never goes back in time for a record, even with a slow clock.
    expect(next["trial:t1"]).toMatchObject({ pending: true, updatedAt: 1001 });
    expect(next["style:s1"]).toMatchObject({ json: null, pending: true });
    expect(pendingRecords(next).map((r) => [r.kind, r.id, r.deleted ?? false])).toEqual([
      ["style", "s1", true],
      ["trial", "t1", false],
    ]);
  });

  it("uses a style's own updatedAt when it is later", () => {
    const items = empty();
    items.style.push({ id: "s1", name: "x", updatedAt: 5000 });
    expect(markLocalChanges(items, {}, 1000)["style:s1"].updatedAt).toBe(5000);
  });

  it("last write wins, and a tie keeps a change that is waiting to be sent", () => {
    const remote = { kind: "style" as const, id: "s1", data: { id: "s1" }, updatedAt: 100 };
    expect(remoteWins(remote, undefined)).toBe(true);
    expect(remoteWins(remote, { json: "{}", updatedAt: 99 })).toBe(true);
    expect(remoteWins(remote, { json: "{}", updatedAt: 101, pending: true })).toBe(false);
    expect(remoteWins(remote, { json: "{}", updatedAt: 100, pending: true })).toBe(false);
    expect(remoteWins(remote, { json: "{}", updatedAt: 100 })).toBe(true);
    expect(shadowOf({ ...remote, deleted: true, data: null }).json).toBeNull();
  });
});
