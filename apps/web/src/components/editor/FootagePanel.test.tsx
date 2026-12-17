import "fake-indexeddb/auto";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourceTranscriptOf, type MediaItem } from "@openreel/core";
import FootagePanel from "./FootagePanel";
import { useProjectStore } from "../../stores/project-store";
import { useSourceMonitorStore } from "../../stores/source-monitor-store";
import { getSourceTranscriptStore } from "../../stores/source-transcript-store";
import { getTakesStore } from "../../stores/takes-store";

const say = (id: string, text: string, at: number) => {
  const tokens = text.split(" ");
  return {
    id,
    text,
    startTime: at,
    endTime: at + tokens.length * 0.3,
    words: tokens.map((token, i) => ({ text: token, startTime: at + i * 0.3, endTime: at + (i + 1) * 0.3 })),
  };
};

const cues = [
  say("a", "The screen is very", 0),
  say("b", "The screen is very bright.", 3),
  say("c", "The screen is very bright.", 7),
  say("d", "Um, battery life is long.", 12),
];

const media = { id: "m1", name: "talk.mp4", type: "video", metadata: { duration: 20 } } as unknown as MediaItem;

function setup(engine = "whisper-words") {
  const record = { version: 1 as const, mediaHash: "h", duration: 20, engine, createdAt: 0, cues };
  useProjectStore.getState().createNewProject();
  useProjectStore.setState((s) => ({
    project: { ...s.project, mediaLibrary: { ...s.project.mediaLibrary, items: [media] } },
  }));
  getSourceTranscriptStore().setState({
    refreshAll: async () => undefined,
    entries: { m1: { status: "ready", mediaHash: "h", record, transcript: sourceTranscriptOf(record) } },
  });
}

const rows = () => screen.getAllByTestId("take-line");
const attempts = (line: number) => within(rows()[line]).getAllByTestId("take");
const transfer = () => {
  const data = new Map<string, string>();
  return {
    get types() {
      return [...data.keys()];
    },
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
  };
};
const boardOf = () => getTakesStore().getState().boards[useProjectStore.getState().project.id];

describe("FootagePanel", () => {
  beforeEach(() => setup());

  it("shows each line with its attempts, signals and the chosen take", async () => {
    render(<FootagePanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(attempts(0)).toHaveLength(3);
    expect(attempts(0)[2].getAttribute("data-chosen")).toBe("true");
    expect(within(attempts(0)[2]).getByTestId("take-chosen").getAttribute("data-chosen-by")).toBe("auto");
    expect(attempts(0)[0].querySelector("[data-signal=cut-off]")).toBeTruthy();
    expect(attempts(0)[0].querySelector("[data-signal=restart]")).toBeTruthy();
    expect(attempts(1)[0].querySelector("[data-signal=filler]")?.textContent).toBe("Fillers: 1");
    expect(screen.queryByTestId("takes-transcribe")).toBeNull();
  });

  it("plays a clicked take in the Source monitor up to its end, without changing the choice", async () => {
    const playRange = vi.fn();
    useSourceMonitorStore.setState({ playRange });
    render(<FootagePanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(within(attempts(0)[1]).getByTestId("take-play"));
    const source = useSourceMonitorStore.getState();
    expect(source).toMatchObject({ tab: "source", mediaId: "m1", position: 3 });
    expect(playRange.mock.calls[0][0]).toBeCloseTo(4.65);
    expect(boardOf().choices).toEqual([]);
  });

  it("says footage and clips, never takes", async () => {
    render(<FootagePanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    const panel = screen.getByTestId("takes-panel");
    expect(panel.getAttribute("aria-label")).toBe("Footage");
    expect(within(rows()[0]).getByText("3 clips")).toBeTruthy();
    const visible = [panel.textContent ?? "", ...[...panel.querySelectorAll("[aria-label],[title]")].flatMap((el) => [el.getAttribute("aria-label") ?? "", el.getAttribute("title") ?? ""])].join(" ");
    expect(visible).not.toMatch(/\btakes?\b/i);
  });

  it("plays a clip while the pointer rests on it and stops when it leaves", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const playRange = vi.fn();
      const stop = vi.fn();
      useSourceMonitorStore.setState({ playRange, stop });
      render(<FootagePanel />);
      await waitFor(() => expect(rows()).toHaveLength(2));
      const clip = attempts(0)[1];
      fireEvent.mouseEnter(clip);
      expect(playRange).not.toHaveBeenCalled();
      await act(async () => void vi.advanceTimersByTime(300));
      expect(playRange).toHaveBeenCalledTimes(1);
      expect(useSourceMonitorStore.getState()).toMatchObject({ mediaId: "m1", position: 3 });
      expect(attempts(0)[1].getAttribute("data-previewing")).toBe("true");
      fireEvent.mouseLeave(attempts(0)[1]);
      expect(stop).toHaveBeenCalledTimes(1);
      // A pointer that only passes over a clip plays nothing.
      fireEvent.mouseEnter(attempts(0)[0]);
      fireEvent.mouseLeave(attempts(0)[0]);
      await act(async () => void vi.advanceTimersByTime(300));
      expect(playRange).toHaveBeenCalledTimes(1);
      expect(boardOf().choices).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clicking a clip makes it the chosen one", async () => {
    render(<FootagePanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    await act(async () => void fireEvent.click(within(attempts(0)[0]).getByTestId("take-pick")));
    expect(attempts(0)[0].getAttribute("data-chosen")).toBe("true");
    expect(attempts(0)[2].getAttribute("data-chosen")).toBeNull();
    expect(within(attempts(0)[0]).getByTestId("take-chosen").getAttribute("data-chosen-by")).toBe("manual");
  });

  it("switches the chosen take and locks it as a manual choice", async () => {
    render(<FootagePanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    await act(async () => void fireEvent.click(within(attempts(0)[1]).getByTestId("take-choose")));
    expect(attempts(0)[1].getAttribute("data-chosen")).toBe("true");
    expect(within(attempts(0)[1]).getByTestId("take-chosen").getAttribute("data-chosen-by")).toBe("manual");
    expect(boardOf().history.at(-1)?.by).toBe("manual");
  });

  it("locks the automatic choice when it is confirmed by hand", async () => {
    render(<FootagePanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    await act(async () => void fireEvent.click(within(attempts(0)[2]).getByTestId("take-choose")));
    expect(within(attempts(0)[2]).getByTestId("take-chosen").getAttribute("data-chosen-by")).toBe("manual");
  });

  it("reorders lines by dragging and with the arrow buttons", async () => {
    render(<FootagePanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    const ids = () => rows().map((row) => row.getAttribute("data-line-id"));
    const [first, second] = ids();
    const dataTransfer = transfer();
    fireEvent.dragStart(within(rows()[1]).getByTestId("take-line-handle"), { dataTransfer });
    fireEvent.dragOver(rows()[0], { dataTransfer });
    await act(async () => void fireEvent.drop(rows()[0], { dataTransfer }));
    expect(ids()).toEqual([second, first]);
    expect(boardOf().order.by).toBe("manual");
    await act(async () => void fireEvent.click(screen.getByLabelText("Move line 1 down")));
    expect(ids()).toEqual([first, second]);
  });

  it("offers to transcribe a clip whose word times are only estimated", async () => {
    setup("whisper");
    const transcribe = vi.fn(async () => ({ status: "ready" as const }));
    getSourceTranscriptStore().setState({ transcribe });
    render(<FootagePanel />);
    fireEvent.click(await screen.findByTestId("takes-transcribe"));
    expect(transcribe).toHaveBeenCalledWith(media);
  });
});
