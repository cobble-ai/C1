import { beforeEach, describe, expect, it, vi } from "vitest";

const made: Array<{ name: string; brief: string }> = [];
vi.mock("./version-timeline", () => ({
  addVersions: (specs: Array<{ name: string; brief: string }>) => {
    made.push(...specs);
    return specs.map((_, i) => `v${i + 9}`);
  },
}));

import { handleInspirationTool } from "./inspiration-tools";
import { checkLink, useInspirationStore } from "../stores/inspiration-store";
import { cardFromReading } from "../services/inspiration/inspiration";

const card = cardFromReading({
  seconds: 21,
  analysed: 21,
  words: "Three mistakes every founder makes on camera. One is this".split(" ").map((text, i) => ({ text, start: 0.1 + i * 0.3, end: 0.35 + i * 0.3 })),
  captions: { seen: 0, frames: 84, position: null, sizePercent: null, color: null, edge: null, weight: null, wordsPerCaption: null, captions: 0 },
  cuts: 7,
  broll: 0.5,
  cutTimes: [1, 2, 5, 8, 11, 14, 17],
  textAt: [{ time: 0, text: true }],
});

describe("inspiration tools", () => {
  beforeEach(() => {
    made.length = 0;
    useInspirationStore.setState({ items: [] });
  });

  it("lists cards and links, and never opens a link", async () => {
    expect((await handleInspirationTool("list_inspiration", {})).text).toMatch(/board is empty/);
    const video = useInspirationStore.getState().addVideo("saved-reel.mp4");
    useInspirationStore.getState().setReading(video.id, card, []);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const added = await handleInspirationTool("add_inspiration_link", { url: "https://www.instagram.com/reel/abc/", note: "great pacing" });
    expect(added.text).toMatch(/will not open or download it/);
    expect(fetchSpy).not.toHaveBeenCalled();
    const list = (await handleInspirationTool("list_inspiration", {})).text;
    expect(list).toMatch(/saved-reel\.mp4: list hook \(“Three mistakes every founder makes on camera\.”\)\. Speaks at 0\.1 s with a list, text on screen, 2 cuts\./);
    expect(list).toMatch(/link https:\/\/www\.instagram\.com\/reel\/abc\/, note: great pacing/);
  });

  it("refuses links that are not web links or carry a login", () => {
    expect(checkLink("file:///Users/me/x.mp4")).toHaveProperty("error");
    expect(checkLink("https://user:pw@example.com/")).toHaveProperty("error");
    expect(checkLink("not a link")).toHaveProperty("error");
  });

  it("keeps hand edits when the video is read again", async () => {
    const video = useInspirationStore.getState().addVideo("a.mp4");
    useInspirationStore.getState().setReading(video.id, card, []);
    const reply = await handleInspirationTool("edit_inspiration", { id: video.id, fields: { hook: "story" } });
    expect(reply.text).toMatch(/story hook/);
    expect((await handleInspirationTool("edit_inspiration", { id: video.id, fields: { hook: "rant" } })).isError).toBe(true);
    useInspirationStore.getState().setReading(video.id, card, []);
    expect(useInspirationStore.getState().items[0].card?.hook).toBe("story");
  });

  it("makes a variation with the reference's hook structure, in the person's words", async () => {
    const video = useInspirationStore.getState().addVideo("ref.mp4");
    useInspirationStore.getState().setReading(video.id, card, []);
    const reply = await handleInspirationTool("apply_inspiration", { id: video.id });
    expect(made).toEqual([{ name: "List hook, like ref.mp4", brief: "Hook structure from ref.mp4: Open with a list, said straight away, with the line on screen as text, 2 cuts in the first 3 s." }]);
    expect(reply.text).toMatch(/^Done\. Made v9/);
    expect(reply.text).toMatch(/in the person's own words that is a list about their video, not the reference's words, and call edit_opening/);
  });
});
