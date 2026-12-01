import { describe, expect, it } from "vitest";
import { ActionHistory } from "../../core/src/actions/action-history.ts";

interface Action {
  type: string;
  id: string;
  timestamp: number;
  params: Record<string, unknown>;
}
import { runAsOneUndoStep } from "./undo-step";

function action(id: string): Action {
  return { type: "clip/setSpeed", id, timestamp: 1, params: { clipId: id, speed: 1 } };
}

function inverse(id: string): Action {
  return { type: "clip/setSpeed", id: `inverse-${id}`, timestamp: 1, params: { clipId: id, speed: 1 } };
}

function historyOf(): { history: ActionHistory; api: { beginHistoryGroup: (d?: string) => void; endHistoryGroup: () => void } } {
  const history = new ActionHistory();
  history.setAutoGroupWindow(0);
  return {
    history,
    api: {
      beginHistoryGroup: (description) => {
        history.beginGroup(description);
      },
      endHistoryGroup: () => {
        history.endGroup();
      },
    },
  };
}

describe("one request, one undo", () => {
  it("collapses every action in one request into one undo step", async () => {
    const { history, api } = historyOf();

    await runAsOneUndoStep(api, "Cut the pause", async () => {
      history.push(action("a"), inverse("a"));
      history.push(action("b"), inverse("b"));
    });

    expect(history.getDisplayHistory()).toHaveLength(1);

    const undone = history.undoGroup();
    expect(undone).toHaveLength(2);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(true);
  });

  it("keeps two requests as two undo steps", async () => {
    const { history, api } = historyOf();

    await runAsOneUndoStep(api, "Trim", async () => {
      history.push(action("a"), inverse("a"));
      history.push(action("b"), inverse("b"));
    });
    await runAsOneUndoStep(api, "Volume", async () => {
      history.push(action("c"), inverse("c"));
    });

    expect(history.getDisplayHistory()).toHaveLength(2);

    expect(history.undoGroup()).toHaveLength(1);
    expect(history.canUndo()).toBe(true);
    expect(history.undoGroup()).toHaveLength(2);
    expect(history.canUndo()).toBe(false);
  });

  it("closes the group when the request throws, so the next edit is not stuck inside it", async () => {
    const { history, api } = historyOf();

    await expect(
      runAsOneUndoStep(api, "Broken", async () => {
        history.push(action("a"), inverse("a"));
        throw new Error("editor rejected the action");
      }),
    ).rejects.toThrow(/rejected/);

    await runAsOneUndoStep(api, "Next", async () => {
      history.push(action("b"), inverse("b"));
    });

    expect(history.getDisplayHistory()).toHaveLength(2);
    expect(history.undoGroup()).toHaveLength(1);
    expect(history.canUndo()).toBe(true);
  });
});
