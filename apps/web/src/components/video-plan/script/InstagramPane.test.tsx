import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Prompt 19, part 2: the Inspiration tab as the person uses it, with the bridge's Instagram calls stood in. Nothing touches Instagram. */
const bridge = { paired: true };
vi.mock("../../../services/instagram/ig-api", async (actual) => ({
  ...(await actual<object>()),
  igAvailable: () => bridge.paired,
  igProfile: vi.fn(),
  igMore: vi.fn(),
  igReel: vi.fn(),
  igDownload: vi.fn(),
  igVideo: vi.fn(),
  igThumb: vi.fn(() => new Promise<string>(() => undefined)),
  igToolStatus: vi.fn(async () => ({ installed: true, version: "2026.12.01", mb: 35, supported: true })),
  igToolInstall: vi.fn(),
  igCacheDelete: vi.fn(async () => ({ id: "x", deleted: "video" })),
}));

const api = await import("../../../services/instagram/ig-api");
const { useInstagramStore } = await import("../../../stores/instagram-store");
const { useInspirationStore } = await import("../../../stores/inspiration-store");
const { InstagramPane, IG_STUDY_EVENT } = await import("./InstagramPane");

const post = (i: number) => ({
  code: `C${i}`, url: `https://www.instagram.com/reel/C${i}/`, kind: "reel" as const, thumb: `https://cdn.example/t${i}.jpg`,
  caption: `Reel number ${i}`, postedAt: 1_766_000_000 - i * 86_400, views: null, likes: null,
});
const PROFILE = {
  handle: "natgeo", name: "National Geographic", pic: "https://cdn.example/pic.jpg", url: "https://www.instagram.com/natgeo/",
  followers: 280_000_000, posts: 31_000, verified: true, items: Array.from({ length: 12 }, (_, i) => post(i + 1)), cursor: "next", signedIn: false,
};
const REEL = {
  code: "C1", url: "https://www.instagram.com/reel/C1/", handle: "natgeo", name: "National Geographic", caption: "A long caption", kind: "reel" as const,
  likes: 12_000, comments: 340, views: null, postedAt: 1_766_000_000, thumb: "https://cdn.example/t1.jpg", videoUrl: null, width: 1080, height: 1920, signedIn: false,
};

beforeEach(() => {
  bridge.paired = true;
  useInstagramStore.setState({ view: null, profiles: {}, reels: {}, ticked: [], sort: "newest", ask: null, passed: [], study: null, notice: "" });
  useInspirationStore.setState({ items: [] });
  vi.mocked(api.igProfile).mockResolvedValue(PROFILE);
  vi.mocked(api.igReel).mockResolvedValue(REEL);
  vi.mocked(api.igDownload).mockReturnValue(new Promise(() => undefined));
});
afterEach(cleanup);

describe("the Inspiration tab", () => {
  it("says the bridge comes first when it isn't connected", () => {
    bridge.paired = false;
    render(<InstagramPane />);
    expect(screen.getByTestId("ig-no-bridge").textContent).toContain("Connect Claude to open Instagram here");
    expect(screen.queryByTestId("ig-paste")).toBeNull();
  });

  it("a pasted profile link shows its header and 12 tiles, and a plain line for anything else", async () => {
    render(<InstagramPane />);
    fireEvent.change(screen.getByTestId("ig-paste"), { target: { value: "hello there" } });
    fireEvent.submit(screen.getByTestId("ig-paste").closest("form")!);
    expect(screen.getByTestId("ig-paste-error").textContent).toMatch(/isn't an Instagram/);

    fireEvent.change(screen.getByTestId("ig-paste"), { target: { value: "https://www.instagram.com/natgeo/?igsh=abc" } });
    fireEvent.submit(screen.getByTestId("ig-paste").closest("form")!);
    await waitFor(() => expect(screen.getAllByTestId("ig-tile")).toHaveLength(12));
    expect(api.igProfile).toHaveBeenCalledWith("@natgeo", expect.anything());
    const profile = screen.getByTestId("ig-profile");
    expect(profile.textContent).toContain("National Geographic");
    expect(profile.textContent).toContain("280M followers");
    // Logged out there are no views: no Most viewed, and a quiet "Sign in to see views" that asks first.
    expect(screen.queryByTestId("ig-sort-most-viewed")).toBeNull();
    fireEvent.click(screen.getByTestId("ig-sign-in"));
    expect(useInstagramStore.getState().ask).toEqual({ kind: "login", label: "@natgeo", optional: true });
    await useInstagramStore.getState().answer(false);
    expect(useInstagramStore.getState().profiles.natgeo.error).toBeUndefined();
    expect(screen.getByTestId("ig-more")).toBeTruthy();
    expect(await screen.findByTestId("ig-tool")).toBeTruthy();
  });

  it("Sign in to see views: when Instagram refuses, the profile stays and a note says why (prompt 20, tried live)", async () => {
    useInstagramStore.getState().openLink("instagram.com/natgeo");
    render(<InstagramPane />);
    await waitFor(() => expect(screen.getAllByTestId("ig-tile")).toHaveLength(12));
    vi.mocked(api.igProfile).mockRejectedValueOnce(new api.IgApiError("signed_in_refused"));
    fireEvent.click(screen.getByTestId("ig-sign-in"));
    await useInstagramStore.getState().answer(true);
    expect(vi.mocked(api.igProfile)).toHaveBeenLastCalledWith("@natgeo", { useLogin: true });
    await waitFor(() => expect(screen.getByTestId("ig-notice").textContent).toContain("didn't give Cobble the views"));
    expect(screen.getAllByTestId("ig-tile")).toHaveLength(12);
    expect(screen.queryByTestId("ig-error")).toBeNull();
    expect(screen.queryByText(/doesn't exist/)).toBeNull();
  });

  it("ticking a tile offers Study 1 reel, which hands the code to the study pipeline", async () => {
    const heard: string[][] = [];
    const listen = (event: Event) => heard.push((event as CustomEvent<{ codes: string[] }>).detail.codes);
    window.addEventListener(IG_STUDY_EVENT, listen);
    useInstagramStore.getState().openLink("instagram.com/natgeo");
    render(<InstagramPane />);
    await waitFor(() => expect(screen.getAllByTestId("ig-tick")).toHaveLength(12));
    fireEvent.click(screen.getAllByTestId("ig-tick")[2]);
    expect(useInstagramStore.getState().ticked).toEqual(["C3"]);
    const button = screen.getByTestId("ig-study");
    expect(button.textContent).toBe("Study 1 reel");
    fireEvent.click(button);
    expect(heard).toEqual([["C3"]]);
    fireEvent.click(screen.getAllByTestId("ig-tick")[4]);
    expect(screen.getByTestId("ig-study").textContent).toBe("Study 2 reels");
    window.removeEventListener(IG_STUDY_EVENT, listen);
  });

  it("clicking a tile opens the reel view with Use as inspiration and Not this one", async () => {
    const heard: string[][] = [];
    const listen = (event: Event) => heard.push((event as CustomEvent<{ codes: string[] }>).detail.codes);
    window.addEventListener(IG_STUDY_EVENT, listen);
    useInstagramStore.getState().openLink("instagram.com/natgeo");
    render(<InstagramPane />);
    await waitFor(() => expect(screen.getAllByTestId("ig-tile")).toHaveLength(12));
    fireEvent.click(screen.getAllByLabelText("Watch this reel")[0]);
    const reel = await screen.findByTestId("ig-reel");
    await waitFor(() => expect(reel.textContent).toContain("12K likes"));
    expect(reel.textContent).toContain("340 comments");
    expect(screen.getByTestId("ig-use").textContent).toBe("Use as inspiration");
    expect(screen.getByTestId("ig-pass")).toBeTruthy();
    fireEvent.click(screen.getByTestId("ig-use"));
    expect(heard).toEqual([["C1"]]);
    expect(useInstagramStore.getState().ticked).toContain("C1");
    fireEvent.click(screen.getByLabelText("Next reel"));
    await waitFor(() => expect(useInstagramStore.getState().view).toMatchObject({ kind: "reel", code: "C2", from: "natgeo" }));
    window.removeEventListener(IG_STUDY_EVENT, listen);
  });

  it("the login question answers through the store", async () => {
    const answer = vi.fn(async () => undefined);
    useInstagramStore.setState({ ask: { kind: "login", label: "@natgeo" }, answer });
    render(<InstagramPane />);
    expect(screen.getByTestId("ig-ask").textContent).toContain("Use your Instagram login from Chrome?");
    fireEvent.click(screen.getByText("Use my Chrome login"));
    expect(answer).toHaveBeenCalledWith(true);
    act(() => useInstagramStore.setState({ ask: { kind: "tool", mb: 35 } }));
    expect(screen.getByTestId("ig-ask").textContent).toContain("yt-dlp, about 35 MB");
    fireEvent.click(screen.getByText("Not now"));
    expect(answer).toHaveBeenLastCalledWith(false);
  });

  it("studied reels show their breakdown and the delete buttons", async () => {
    const item = useInspirationStore.getState().addStudied({ platform: "instagram", code: "C1", url: REEL.url, handle: "natgeo", name: "", views: null, likes: 12_000, comments: 3, postedAt: null, thumb: "" });
    useInspirationStore.getState().setStudied(item.id, { breakdown: { hook: "Says the number first", format: "Talking head", pace: "", captions: "", roll: "", length: "", payoff: "", numbers: "", whyItWorked: "Possibly the number" } });
    useInspirationStore.setState((s) => ({ items: s.items.map((i) => ({ ...i, status: "ready" as const })) }));
    render(<InstagramPane />);
    fireEvent.click(screen.getByTestId("insp-more"));
    expect(screen.getByTestId("insp-breakdown").textContent).toContain("Says the number first");
    fireEvent.click(screen.getByTestId("insp-delete-video"));
    await waitFor(() => expect(useInspirationStore.getState().items[0].videoKept).toBe(false));
    expect(api.igCacheDelete).toHaveBeenCalledWith("C1", true);
    fireEvent.click(screen.getByTestId("insp-delete-all"));
    await waitFor(() => expect(useInspirationStore.getState().items).toHaveLength(0));
  });
});
