import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProgramMonitorOverlays } from "./ProgramMonitorOverlays";
import { useColorMonitorStore } from "../../../stores/color-monitor-store";

afterEach(() => {
  cleanup();
  useColorMonitorStore.setState({ falseColor: false });
});

describe("Program monitor false colour", () => {
  it("shows the IRE band overlay and legend only while toggled on", () => {
    render(<ProgramMonitorOverlays />);
    expect(screen.queryByTestId("false-color-overlay")).toBeNull();
    // Nothing sits on the footage until it is turned on, in the preview's menu.
    expect(screen.queryByLabelText("Toggle false colour")).toBeNull();
    expect(screen.queryByTestId("dropped-frame-indicator")).toBeNull();
    act(() => useColorMonitorStore.getState().setFalseColor(true));
    expect(screen.getByTestId("false-color-overlay")).toBeTruthy();
    expect(screen.getByText("Skin")).toBeTruthy();
    expect(screen.getByText("Clipped")).toBeTruthy();
    // driven from the store too (scopes panel, agent tools)
    fireEvent.click(screen.getByLabelText("Toggle false colour"));
    expect(screen.queryByTestId("false-color-overlay")).toBeNull();
  });
});
