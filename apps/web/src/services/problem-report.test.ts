import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACTIONS, noteAction, noteError, noteProblem, readProblemLog, resetProblemLog, scrubError, setPrivateWords, type ActionKey, type ErrorKey } from "./problem-log";
import { collectWords, editOf, screenOf } from "./problem-recorder";
import { browserOf, cleanVersion, clipGroups, reportText, type ReportFacts } from "./problem-report";

/** A project full of things that must never come out. Some are made only of ordinary technical words, on purpose. */
const PROJECT = {
  id: "p1",
  name: "Launch of Zebrafish",
  mediaLibrary: { items: [{ id: "m1", name: "Anna interview final.mov", metadata: { codec: "hevc" } }, { id: "m2", name: "The Source File.mp4" }] },
  timeline: { tracks: [{ name: "Peter's voice", clips: [{ text: "We nearly ran out of money in March" }] }], subtitles: [{ text: "the server could not open the file" }] },
  videoPlan: { plan: { lines: [{ text: "Nobody wanted to buy it until the first customer called" }, { text: "Stop working." }] } },
};
const words = () => collectWords(PROJECT);

const facts: ReportFacts = {
  now: Date.UTC(2027, 0, 12, 16, 5), screen: "open-new-video", busy: ["transcribing"], editor: "0.1.2", build: "B8xQz1_a",
  bridge: { state: "current", version: "0.2.0+1a2b3c4d5e6f70" }, claude: { state: "ready", version: "2.1.4 (Claude Code)" }, browser: "Chrome 143", system: "macOS",
  ...clipGroups([
    ...Array.from({ length: 20 }, () => ({ type: "video", metadata: { width: 3840, height: 2160, codec: "hvc1.2.4.L153", frameRate: 25, duration: 48 } })),
    ...Array.from({ length: 3 }, () => ({ type: "audio", metadata: { codec: "aac", duration: 20 } })),
  ]),
};
const report = () => reportText(facts, readProblemLog(), "en-GB");

beforeEach(() => { sessionStorage.clear(); resetProblemLog(); setPrivateWords(words); });
afterEach(() => setPrivateWords(null));

describe("hostile errors", () => {
  const HOSTILE: Array<[string, string, string[]]> = [
    ["a path with spaces", "ENOENT: no such file or directory, open '/Users/anna novak/My Videos/launch day/take 3.mov'", ["anna", "novak", "Videos", "launch", "day", "take", "mov"]],
    ["a path with no quotes", "Failed to open /Users/anna novak/My Videos/secret plan.mp4 for reading", ["anna", "novak", "Videos", "secret", "plan"]],
    ["a Windows path", "Cannot read C:\\Users\\Anna Novak\\Desktop\\pitch deck.mp4", ["Anna", "Novak", "Desktop", "pitch", "deck"]],
    ["the project's name", "Could not save project Launch of Zebrafish: the database is closed", ["Launch", "Zebrafish"]],
    ["the project's name, in other case", "could not save launch of zebrafish", ["launch", "zebrafish"]],
    ["a clip's name made of plain words", "Could not decode The Source File.mp4", ["Source File", "Source", ".mp4"]],
    ["a script line", "Invalid caption: We nearly ran out of money in March", ["nearly", "money", "March", "ran out"]],
    ["a script line made of technical words", "Failed: the server could not open the file", ["server could not", "open the file", "not open"]],
    ["a two-word script line", "Error: stop working", ["stop", "working"]],
    ["an email", "User peter.z+cobble@example.com is not allowed", ["peter", "example", "@", "cobble"]],
    ["a token", "Rejected token sk-ant-api03-AbCdEf123456_ghIJkl-7890", ["sk-ant", "AbCdEf", "7890", "api03"]],
    ["a hex key", "COBBLE_BRIDGE_TOKEN=9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a3928 was refused", ["9f8e", "COBBLE_BRIDGE"]],
    ["base64", "Bad value eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0", ["eyJ"]],
    ["an address with a key", "Failed to fetch https://api.example.com/v1/thing?key=abc123&user=anna", ["example", "abc123", "anna", "http", "?", "key="]],
    ["a host and port", "connect ECONNREFUSED 192.168.1.14:47321 at annas-macbook.local", ["192", "47321", "annas", "macbook", "local"]],
    ["curly quotes", "Cannot find clip “Interview with Marta” in the timeline", ["Marta", "Interview"]],
    ["a quote that never closes", "Unexpected token in \"my secret script about", ["secret", "script about", "my"]],
    ["a name nobody listed", "Marta Kowalska was not found", ["Marta", "Kowalska"]],
    ["another alphabet", "Не удалось открыть Анна Новак", ["Анна", "Новак"]],
    ["a phone number", "Invalid number 555 123 4567", ["555", "123", "4567"]],
    ["a second line", "Failed to save\nAnna Novak, Prague", ["Anna", "Prague"]],
  ];
  it.each(HOSTILE)("%s never gets out", (_, message, secrets) => {
    noteError(new TypeError(message));
    const kept = `${JSON.stringify(readProblemLog())}\n${sessionStorage.getItem("cobble-problem-log")}\n${report().split("Last errors")[1]}`;
    for (const secret of secrets) expect(kept).not.toContain(secret);
  });

  it("puts nothing of them in the kept log, all together", () => {
    for (const [, message] of HOSTILE) noteError(new Error(message));
    const kept = sessionStorage.getItem("cobble-problem-log")!;
    for (const [, , secrets] of HOSTILE) for (const secret of secrets.filter((item) => item.length > 3)) expect(kept).not.toContain(secret);
  });

  it("an error's name is used only when the browser has it", () => {
    expect(scrubError({ name: "Anna Novak", message: "x" }).type).toBe("Error");
    expect(scrubError(new DOMException("The quota has been exceeded.", "QuotaExceededError"))).toEqual({ type: "QuotaExceededError", text: "The quota has been exceeded" });
  });

  it("keeps what helps", () => {
    expect(scrubError(new TypeError("Cannot read properties of undefined (reading 'duration')")).text).toBe("Cannot read properties of undefined reading …");
    expect(scrubError(new Error("Failed to decode frame 12: decoder closed")).text).toBe("Failed to decode frame 12 decoder closed");
  });

  it("keeps only the type while the project can't be looked at", () => {
    setPrivateWords(null);
    expect(scrubError(new TypeError("Launch of Zebrafish failed"))).toEqual({ type: "TypeError", text: "" });
  });

  it("does not trust what a reload finds", () => {
    sessionStorage.setItem("cobble-problem-log", JSON.stringify({
      actions: [{ at: 1, did: "Read Anna's diary" }, { at: 2, did: "open-home", count: "Anna" }],
      errors: [{ at: 3, kind: "anna", type: "Anna", text: "Anna Novak failed" }, { at: "x" }],
    }));
    resetProblemLog(true);
    expect(readProblemLog()).toEqual({ actions: [{ at: 2, did: "open-home" }], errors: [{ at: 3, type: "Error", text: "… failed" }] });
  });

  it("takes only names from the lists", () => {
    noteAction("Anna" as ActionKey);
    noteAction("constructor" as ActionKey);
    noteProblem("toString" as ErrorKey);
    expect(readProblemLog()).toEqual({ actions: [], errors: [] });
  });
});

describe("the log", () => {
  it("is short, joins repeats, and survives a reload", () => {
    for (let i = 0; i < 40; i++) noteAction(i % 2 ? "edit-clips" : "edit-text");
    noteAction("clips-added", 20);
    noteAction("clips-added", 3);
    noteProblem("import-broken");
    const before = readProblemLog();
    expect(before.actions).toHaveLength(10);
    expect(before.actions.at(-1)).toMatchObject({ did: "clips-added", count: 23 });
    resetProblemLog(true);
    expect(readProblemLog()).toEqual(before);
  });

  it("names screens and edits without their addresses or labels", () => {
    expect(screenOf("#/project/9f8e7d6c-anna/script?x=1")).toBe("open-plan");
    expect(screenOf("#/anna-novak")).toBe("open-other");
    expect(screenOf("#/constructor")).toBe("open-other");
    expect(screenOf("")).toBe("open-home");
    expect(editOf("subtitle/update")).toBe("edit-text");
    expect(ACTIONS[editOf("anna/novak")]).toBe("Changed the video");
  });
});

describe("the report", () => {
  it("reads as a person would write it", () => {
    noteAction("open-new-video");
    noteAction("clips-added", 23);
    noteProblem("import-broken");
    const text = report();
    expect(text).toContain("Screen: New video, clips were being transcribed");
    expect(text).toContain("Clips: 23 clips, 17 min\n- 20 × 4K HEVC 25 fps\n- 3 × AAC");
    expect(text).toContain("Cobble: 0.1.2 (B8xQz1_a)");
    expect(text).toContain("Bridge: 0.2.0+1a2b3c4d5e6f70, up to date");
    expect(text).toContain("Claude Code: 2.1.4, ready");
    expect(text).toContain("Browser: Chrome 143, macOS");
    expect(text).toMatch(/Added clips: 23/);
    expect(text).toMatch(/Clip not added: could not be read/);
  });

  it("says one kind of clip on one line", () => {
    const text = reportText({ ...facts, ...clipGroups(Array.from({ length: 23 }, () => ({ type: "video", metadata: { width: 2160, height: 3840, codec: "hevc", frameRate: 25, duration: 44.4 } }))) }, { actions: [], errors: [] }, "en-GB");
    expect(text).toContain("Clips: 23 clips, 4K HEVC 25 fps, 17 min");
  });

  it("lets no hostile version, codec or browser through", () => {
    expect(cleanVersion("anna@example.com")).toBeUndefined();
    expect(cleanVersion("/Users/anna/2.1.4/claude")).toBeUndefined();
    expect(cleanVersion("0.2.0+token-anna")).toBeUndefined();
    const { clips } = clipGroups([{ type: "video", metadata: { codec: "Anna's codec", width: 1920, height: 1080 } }]);
    expect(reportText({ ...facts, clips, build: "/Users/anna" }, { actions: [], errors: [] })).not.toMatch(/anna/i);
    expect(browserOf({ userAgent: "Mozilla/5.0 (Macintosh; Anna) AppleWebKit/605 Version/18.1 Safari/605" })).toEqual({ browser: "Safari 18.1", system: "macOS" });
  });
});
