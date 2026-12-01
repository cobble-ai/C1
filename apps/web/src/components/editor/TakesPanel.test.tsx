import "fake-indexeddb/auto";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourceTranscriptOf, type MediaItem } from "@openreel/core";
import TakesPanel from "./TakesPanel";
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

describe("TakesPanel", () => {
  beforeEach(() => setup());

  it("shows each line with its attempts, signals and the chosen take", async () => {
    render(<TakesPanel />);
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
    render(<TakesPanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(within(attempts(0)[1]).getByTestId("take-play"));
    const source = useSourceMonitorStore.getState();
    expect(source).toMatchObject({ tab: "source", mediaId: "m1", position: 3 });
    expect(playRange.mock.calls[0][0]).toBeCloseTo(4.65);
    expect(boardOf().choices).toEqual([]);
  });

  it("switches the chosen take and locks it as a manual choice", async () => {
    render(<TakesPanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    await act(async () => void fireEvent.click(within(attempts(0)[1]).getByTestId("take-choose")));
    expect(attempts(0)[1].getAttribute("data-chosen")).toBe("true");
    expect(within(attempts(0)[1]).getByTestId("take-chosen").getAttribute("data-chosen-by")).toBe("manual");
    expect(boardOf().history.at(-1)?.by).toBe("manual");
  });

  it("locks the automatic choice when it is confirmed by hand", async () => {
    render(<TakesPanel />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    await act(async () => void fireEvent.click(within(attempts(0)[2]).getByTestId("take-choose")));
    expect(within(attempts(0)[2]).getByTestId("take-chosen").getAttribute("data-chosen-by")).toBe("manual");
  });

  it("reorders lines by dragging and with the arrow buttons", async () => {
    render(<TakesPanel />);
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
    render(<TakesPanel />);
    fireEvent.click(await screen.findByTestId("takes-transcribe"));
    expect(transcribe).toHaveBeenCalledWith(media);
  });
});
