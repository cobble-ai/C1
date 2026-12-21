import { describe, expect, it } from "vitest";
import { atQueryAt, dropAtQuery, insertMention, mentionContext, menuRows, type Mention, type MentionSources } from "./mentions";

const item = (kind: Mention["kind"], id: string, name: string): Mention => ({ kind, id, name, detail: "", data: `@${name} data` });
const sources: MentionSources = {
  style: [item("style", "s1", "Calm talk"), item("style", "s2", "Fast cuts")],
  video: [item("video", "v1", "Launch day")],
  inspiration: [item("inspiration", "i1", "Reef reel")],
  media: [item("media", "m1", "IMG_0042.mov")],
};

describe("@ in the box (prompt 20, part 7)", () => {
  it("finds the @ word before the caret, only at the start or after a space", () => {
    expect(atQueryAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(atQueryAt("compare with @fa", 16)).toEqual({ start: 13, query: "fa" });
    expect(atQueryAt("mail me at peter@example", 24)).toBeNull();
    expect(atQueryAt("@fast cuts", 10)).toBeNull();
  });

  it("shows the four groups, a rule and Upload; typing filters across every group", () => {
    expect(menuRows(sources, null, "").map((row) => (row.type === "group" ? row.label : row.type))).toEqual(["Styles", "Your videos", "Inspiration", "Library", "rule", "upload"]);
    const typed = menuRows(sources, null, "ree");
    expect(typed.map((row) => (row.type === "item" ? row.item.name : row.type))).toEqual(["Reef reel"]);
    expect(menuRows(sources, null, "lib").map((row) => (row.type === "group" ? row.label : row.type))).toEqual(["Library"]);
    expect(menuRows(sources, "style", "").map((row) => (row.type === "item" ? row.item.name : ""))).toEqual(["Calm talk", "Fast cuts"]);
    expect(menuRows(sources, "style", "fast")).toHaveLength(1);
  });

  it("a pick replaces the @ word with @Name and a space; Upload takes the @ word out", () => {
    expect(insertMention("like @fa please", { start: 5, query: "fa" }, "Fast cuts")).toEqual({ text: "like @Fast cuts please", caret: 16 });
    expect(insertMention("@", { start: 0, query: "" }, "Reef reel")).toEqual({ text: "@Reef reel ", caret: 11 });
    expect(insertMention("@", { start: 0, query: "" }, "@natgeo's reel").text).toBe("@natgeo's reel ");
    expect(dropAtQuery("look @up", { start: 5, query: "up" })).toEqual({ text: "look ", caret: 5 });
  });

  it("the agent gets each picked item's data once", () => {
    const reef = sources.inspiration[0];
    const text = mentionContext([reef, sources.style[1], reef]);
    expect(text).toContain("pointed at these with @");
    expect(text.match(/Reef reel data/g)).toHaveLength(1);
    expect(text).toContain("Fast cuts data");
    expect(mentionContext([])).toBe("");
  });
});
