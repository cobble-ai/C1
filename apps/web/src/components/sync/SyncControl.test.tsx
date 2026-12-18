import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SyncApi } from "../../services/sync/api";
import { SyncClient, useSyncStatus } from "../../services/sync/sync-client";
import { SyncControl, SyncControlFor, SyncMount } from "./SyncControl";

afterEach(() => {
  cleanup();
  useSyncStatus.setState({ status: "signed-out", user: null, methods: null, problem: null });
});

function fakeClient() {
  const fetchSpy = vi.fn(() => Promise.reject(new Error("unused")));
  const client = new SyncClient(new SyncApi("http://sync.test", fetchSpy as unknown as typeof fetch), { storage: null });
  client.sendCode = vi.fn(async () => undefined);
  client.signInWithCode = vi.fn(async () => undefined);
  client.signInWith = vi.fn(async () => undefined);
  client.signOut = vi.fn(async () => undefined);
  client.deleteAccount = vi.fn(async () => undefined);
  client.exportData = vi.fn(async () => new Blob(["{}"]));
  return { client, fetchSpy };
}

describe("sync controls", () => {
  it("render nothing and make no request when no sync server is set", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { container } = render(<><SyncControl /><SyncMount /></>);
    expect(container.innerHTML).toBe("");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("shows Sign in to sync, and a dialog with only the methods that are on", async () => {
    const { client } = fakeClient();
    useSyncStatus.setState({ methods: { emailCode: true, google: false, github: true } });
    render(<SyncControlFor client={client} />);
    fireEvent.click(screen.getByTestId("sync-button"));
    expect(screen.getByTestId("sync-sign-in")).toBeTruthy();
    expect(screen.queryByTestId("sync-google")).toBeNull();
    expect(screen.getByTestId("sync-github")).toBeTruthy();

    fireEvent.change(screen.getByTestId("sync-email"), { target: { value: "ann@x.test" } });
    await act(async () => fireEvent.click(screen.getByTestId("sync-send-code")));
    expect(client.sendCode).toHaveBeenCalledWith("ann@x.test");
    fireEvent.change(screen.getByTestId("sync-code"), { target: { value: "123456" } });
    await act(async () => fireEvent.click(screen.getByTestId("sync-enter-code")));
    expect(client.signInWithCode).toHaveBeenCalledWith("ann@x.test", "123456");
  });

  it("hides email when only OAuth is on", () => {
    const { client } = fakeClient();
    useSyncStatus.setState({ methods: { emailCode: false, google: true, github: false } });
    render(<SyncControlFor client={client} />);
    fireEvent.click(screen.getByTestId("sync-button"));
    expect(screen.queryByTestId("sync-email")).toBeNull();
    expect(screen.getByTestId("sync-google")).toBeTruthy();
  });

  it("when signed in, shows the status and a menu with sign out, export and delete", async () => {
    const { client } = fakeClient();
    useSyncStatus.setState({ status: "synced", user: { id: "u", email: "ann@x.test", name: "" } });
    render(<SyncControlFor client={client} />);
    expect(screen.getByTestId("sync-status").textContent).toContain("Synced");
    act(() => useSyncStatus.setState({ status: "offline" }));
    expect(screen.getByTestId("sync-status").textContent).toContain("Offline");

    fireEvent.click(screen.getByTestId("sync-status"));
    expect(screen.getByText("Sign out")).toBeTruthy();
    expect(screen.getByText("Export my data")).toBeTruthy();
    fireEvent.click(screen.getByTestId("sync-delete"));
    await act(async () => fireEvent.click(screen.getByTestId("sync-delete-confirm")));
    expect(client.deleteAccount).toHaveBeenCalled();
  });
});
