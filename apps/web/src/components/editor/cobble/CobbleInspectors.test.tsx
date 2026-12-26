import "../../../test/install-local-storage-mock";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Clip, CodeOverlay, Project, Subtitle } from "@openreel/core";
import { createEmptyProject } from "../../../stores/project/project-helpers";
import { useProjectStore } from "../../../stores/project-store";
import { useUIStore } from "../../../stores/ui-store";

const runControl = vi.hoisted(() => vi.fn(async () => ({ ok: true, text: "Done." })));
vi.mock("./edit", async (original) => ({ ...(await original<typeof import("./edit")>()), runControl }));
vi.mock("../../../agent-bridge/overlay-sandbox", () => ({
  renderInSandbox: vi.fn(async (job: { times: number[] }) => job.times.map((time) => ({ time, error: "The overlay did not draw." }))),
}));
vi.mock("../../../agent-bridge/version-timeline", () => ({ rememberVersion: vi.fn() }));

import { InspectorPanel } from "../InspectorPanel";
import { CobbleCaptionInspector } from "./CobbleCaptionInspector";
import { CobbleClipInspector } from "./CobbleClipInspector";
import { CobbleOverlayInspector } from "./CobbleOverlayInspector";

const CLIP = "clip-7f3a9c";
const TRACK = "track-1";
const OVERLAY = "overlay-91b2";
const CUE = "cue-44d0";

const clip = (): Clip => ({
  id: CLIP, mediaId: "media-1", trackId: TRACK, startTime: 1, duration: 4, inPoint: 0.5, outPoint: 4.5,
  effects: [], audioEffects: [], keyframes: [], volume: 0.8, speed: 1,
  transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1 },
});
const cue = (): Subtitle => ({
  id: CUE, text: "The camera has", startTime: 1, endTime: 2.4,
  style: { fontFamily: "Impact", fontSize: 32, color: "#ffff00", backgroundColor: "rgba(0, 0, 0, 0.8)", position: "bottom" },
});
const overlay = (): CodeOverlay => ({ id: OVERLAY, start: 0.5, duration: 2, template: "counting-number", code: "function(){}", params: { to: 23, label: "users" } });

function seed(extra: Partial<Project> = {}): void {
  const empty = createEmptyProject("Cobble inspector");
  useProjectStore.setState({
    project: {
      ...empty,
      mediaLibrary: { ...empty.mediaLibrary, items: [{ id: "media-1", name: "three-scenes.mp4", type: "video", fileHandle: null, blob: null, metadata: { duration: 6, width: 640, height: 360, frameRate: 30, codec: "", sampleRate: 0, channels: 0, fileSize: 1 }, thumbnailUrl: null, waveformData: null } as never] },
      timeline: { ...empty.timeline, duration: 5, subtitles: [cue()], tracks: [{ id: TRACK, type: "video", name: "Main", clips: [clip()], transitions: [], locked: false, hidden: false, muted: false, solo: false }] },
      codeOverlays: [overlay()],
      ...extra,
    },
  });
}

beforeEach(() => { runControl.mockClear(); window.localStorage.removeItem("cobble-show-openreel-extras"); seed(); });
afterEach(() => { cleanup(); useUIStore.getState().clearSelection(); });

/** Sections start folded: open one from its heading, as a person does. */
const unfold = (title: string) => {
  const toggle = within(screen.getByRole("region", { name: title })).getByRole("button", { name: title });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
};
const release = (label: string, value: string) => {
  const slider = screen.getByLabelText(label);
  fireEvent.change(slider, { target: { value } });
  fireEvent.pointerUp(slider);
};
const typeNumber = (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};

describe("clip inspector", () => {
  it("shows trim, speed, volume and fades, with no id on screen", () => {
    const { container } = render(<CobbleClipInspector clipId={CLIP} />);
    for (const title of ["Trim", "Speed", "Volume and fades"]) expect(screen.getByRole("region", { name: title })).toBeInTheDocument();
    unfold("Volume and fades");
    expect(screen.getByRole("group", { name: "Fades" })).toBeInTheDocument();
    expect(screen.getByText("three-scenes.mp4")).toBeInTheDocument();
    expect(container.textContent).not.toContain(CLIP);
    expect(container.textContent).not.toContain("media-1");
  });

  it("calls the agent tool of the same name for each control", () => {
    render(<CobbleClipInspector clipId={CLIP} />);
    typeNumber("Trim start, seconds", "1");
    expect(runControl).toHaveBeenLastCalledWith("edit_trim", { clipId: CLIP, inPoint: 1 }, expect.any(String));
    typeNumber("Trim end, seconds", "4");
    expect(runControl).toHaveBeenLastCalledWith("edit_trim", { clipId: CLIP, outPoint: 4 }, expect.any(String));
    fireEvent.click(screen.getByRole("radio", { name: "2×" }));
    expect(runControl).toHaveBeenLastCalledWith("edit_speed", { clipId: CLIP, speed: 2 }, expect.any(String));
    unfold("Volume and fades");
    release("Volume level", "0.5");
    expect(runControl).toHaveBeenLastCalledWith("edit_volume", { clipId: CLIP, volume: 0.5 }, expect.any(String));
    release("Fade in", "1.5");
    expect(runControl).toHaveBeenLastCalledWith("edit_fades", { clipId: CLIP, fadeIn: 1.5 }, expect.any(String));
    release("Fade out", "2");
    expect(runControl).toHaveBeenLastCalledWith("edit_fades", { clipId: CLIP, fadeOut: 2 }, expect.any(String));
  });

  it("does not send half-typed or out-of-range values", () => {
    render(<CobbleClipInspector clipId={CLIP} />);
    typeNumber("Trim start, seconds", "9");
    typeNumber("Custom speed", "40");
    expect(runControl).not.toHaveBeenCalled();
  });

  it("says what to do when the clip is gone", () => {
    render(<CobbleClipInspector clipId="missing" />);
    expect(screen.getByTestId("panel-empty")).toHaveTextContent("Click a clip on the timeline");
  });
});

describe("caption inspector", () => {
  it("shows a preview, style, words per caption and position", () => {
    render(<CobbleCaptionInspector subtitleId={CUE} />);
    for (const title of ["Preview", "Style", "Words per caption", "Position"]) expect(screen.getByRole("region", { name: title })).toBeInTheDocument();
    expect(screen.getByText("Caption 1 of 1 · 0:01.0 to 0:02.4")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  });

  it("calls edit_captions for style, size, words and position, and play_range for the preview", () => {
    render(<CobbleCaptionInspector subtitleId={CUE} />);
    fireEvent.click(screen.getByRole("button", { name: "Minimal" }));
    expect(runControl).toHaveBeenLastCalledWith("edit_captions", { style: "minimal" }, expect.any(String));
    fireEvent.click(screen.getByRole("radio", { name: "Top" }));
    expect(runControl).toHaveBeenLastCalledWith("edit_captions", { position: "top" }, expect.any(String));
    typeNumber("Most words in a caption", "2");
    expect(runControl).toHaveBeenLastCalledWith("edit_captions", { wordsPerCaption: 2 }, expect.any(String));
    typeNumber("Caption text size", "40");
    expect(runControl).toHaveBeenLastCalledWith("edit_captions", { size: 40 }, expect.any(String));
    fireEvent.click(screen.getByRole("button", { name: "Play this caption" }));
    expect(runControl).toHaveBeenLastCalledWith("play_range", { start: 1, end: 2.4 }, expect.any(String));
  });
});

describe("motion graphic inspector", () => {
  it("shows its settings, and says so when the preview cannot draw", async () => {
    const { container } = render(<CobbleOverlayInspector overlayId={OVERLAY} />);
    expect(screen.getByText("Counting number")).toBeInTheDocument();
    expect(screen.getByLabelText("To")).toHaveValue(23);
    expect(screen.getByLabelText("Label")).toHaveValue("users");
    await waitFor(() => expect(screen.getByTestId("panel-error")).toHaveTextContent("The overlay did not draw."));
    expect(container.textContent).not.toContain(OVERLAY);
  });

  it("changes parameters, timing and removal through edit_code_overlay and remove_code_overlay", async () => {
    render(<CobbleOverlayInspector overlayId={OVERLAY} />);
    typeNumber("To", "40");
    expect(runControl).toHaveBeenLastCalledWith("edit_code_overlay", { id: OVERLAY, params: { to: 40 } }, expect.any(String));
    const label = screen.getByLabelText("Label");
    fireEvent.change(label, { target: { value: "viewers" } });
    fireEvent.blur(label);
    expect(runControl).toHaveBeenLastCalledWith("edit_code_overlay", { id: OVERLAY, params: { label: "viewers" } }, expect.any(String));
    typeNumber("Motion graphic start, seconds", "1");
    expect(runControl).toHaveBeenLastCalledWith("edit_code_overlay", { id: OVERLAY, start: 1 }, expect.any(String));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove this motion graphic" })); });
    expect(runControl).toHaveBeenLastCalledWith("remove_code_overlay", { id: OVERLAY }, expect.any(String));
  });
});

describe("inspector panel", () => {
  it("shows the project and its captions when nothing is selected", () => {
    render(<InspectorPanel />);
    expect(screen.getByTestId("cobble-project-inspector")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Project" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Captions" })).toBeInTheDocument();
    unfold("Project");
    const settings = useProjectStore.getState().project.settings;
    expect(screen.getByLabelText("Resolution")).toHaveValue(`${settings.width}×${settings.height}`);
    expect(screen.getByLabelText("Frame rate")).toHaveValue(String(settings.frameRate));
    expect(screen.queryByText("Nothing selected")).toBeNull();
    expect(screen.queryByRole("region", { name: "What differs" })).toBeNull();
  });

  it("changes the frame from the Project section, and the captions through the agent's tool", async () => {
    const updateSettings = vi.spyOn(useProjectStore.getState(), "updateSettings").mockResolvedValue({ success: true } as never);
    render(<InspectorPanel />);
    unfold("Project");
    unfold("Captions");
    fireEvent.change(screen.getByLabelText("Frame rate"), { target: { value: "24" } });
    expect(updateSettings).toHaveBeenLastCalledWith({ frameRate: 24 });
    useProjectStore.setState({ hasOpenProject: true });
    fireEvent.change(screen.getByLabelText("Aspect ratio"), { target: { value: "9:16" } });
    await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(2));
    const [{ width, height }] = updateSettings.mock.calls.at(-1)! as [{ width: number; height: number }];
    expect(height).toBeGreaterThan(width);
    fireEvent.change(screen.getByLabelText("Words at a time"), { target: { value: "2" } });
    expect(runControl).toHaveBeenLastCalledWith("edit_captions", { wordsPerCaption: 2 }, expect.any(String));
    updateSettings.mockRestore();
  });

  it("folds a section away from its heading and opens it again", () => {
    render(<InspectorPanel />);
    const toggle = within(screen.getByRole("region", { name: "Project" })).getByRole("button", { name: "Project" });
    unfold("Project");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Resolution")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Resolution")).toBeInTheDocument();
  });

  it.each([
    ["clip", { type: "clip" as const, id: CLIP, trackId: TRACK }],
    ["caption", { type: "subtitle" as const, id: CUE }],
    ["overlay", { type: "motion-instance" as const, id: OVERLAY }],
  ])("shows the %s controls for that selection", async (kind, item) => {
    const { container } = render(<InspectorPanel />);
    act(() => useUIStore.getState().select(item));
    await waitFor(() => expect(container.querySelector(`[data-cobble-inspector="${kind}"]`)).not.toBeNull());
  });
});
