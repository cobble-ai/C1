import { describe, expect, it } from "vitest";
import { claudeProblem, CONNECTION_LOST, exportProblem, importProblem, importWords, isDiskFull, notReadyWords, plainExportError, problemWords, replyProblem, type ClaudeProblem, type ImportProblem } from "./plain-errors";

const words = (raw: string) => problemWords(claudeProblem(raw));

describe("Claude's limit, in the words Claude Code uses for it", () => {
  it.each([
    ["Claude usage limit reached. Your limit will reset at 3pm", "3pm"],
    ["Claude AI usage limit reached. Your limit will reset at 3pm (Europe/Prague).", "3pm"],
    ["You've hit your limit · resets 3:30pm (America/New_York)", "3:30pm"],
    ["You’ve hit your session limit · resets 11pm", "11pm"],
    ["5-hour limit reached ∙ resets 3pm", "3pm"],
    ["Weekly limit reached ∙ resets Oct 6, 1pm", "Oct 6, 1pm"],
  ])("%s", (raw, time) => {
    expect(claudeProblem(raw)).toEqual({ kind: "limit", resets: time });
    expect(words(raw)).toContain("your Claude plan's limit");
    expect(words(raw)).toContain(time);
    expect(words(raw)).toContain("edit by hand");
  });

  it("reads the time after the bar, and does without one", () => {
    expect(claudeProblem("Claude AI usage limit reached|1798300800").resets).toMatch(/\d/);
    expect(words("You've hit your limit")).toBe("You've reached your Claude plan's limit. Try again later. You can still edit by hand.");
  });

  it("never repeats anything but a time", () => {
    const raw = "You've hit your limit · resets when /Users/anna/secret.txt says so";
    expect(claudeProblem(raw)).toEqual({ kind: "limit" });
    expect(words(raw)).not.toMatch(/anna|secret/);
  });
});

describe("everything else that stops a request", () => {
  it.each<[string, ClaudeProblem]>([
    ['API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit."}}', "limit"],
    ['API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', "busy"],
    ["API Error: 500 Internal server error", "busy"],
    ["Credit balance is too low", "credit"],
    ["Not logged in · Please run /login", "signed-out"],
    ["API Error: 401 OAuth token has expired", "signed-out"],
    ["API Error: Connection error. (getaddrinfo ENOTFOUND api.anthropic.com)", "offline"],
    ["fetch failed", "offline"],
    ["Prompt is too long", "too-long"],
    ["There's an issue with the selected model (x). It may not exist or you may not have access to it.", "model"],
    ["No agent is installed.", "missing"],
    [CONNECTION_LOST, "connection-lost"],
    ["ENOMEM: something odd at /Users/anna/x.js:12", "unknown"],
    ["", "unknown"],
  ])("%s", (raw, kind) => {
    expect(claudeProblem(raw).kind).toBe(kind);
    const said = words(raw);
    expect(said.split(/\s+/).length).toBeLessThanOrEqual(20);
    expect(said).not.toMatch(/API|\d{3}|ENOTFOUND|\{|\/|!|—/);
  });

  it("finds a limit in a reply that ended fine, and leaves an answer about limits alone", () => {
    expect(replyProblem("Claude AI usage limit reached|1798300800")?.kind).toBe("limit");
    expect(replyProblem("5-hour limit reached ∙ resets 3pm")?.kind).toBe("limit");
    expect(replyProblem("I cut the part where you say your usage limit was reached.")).toBeNull();
    expect(replyProblem("Done. The captions are on.")).toBeNull();
  });
});

describe("why a message can't be sent", () => {
  it("says it for every state, and nothing when it can", () => {
    expect(notReadyWords({ status: "paired", cli: { state: "ready" } })).toBeNull();
    expect(notReadyWords({ status: "offline", cli: null })).toMatch(/Connect Claude/);
    expect(notReadyWords({ status: "refused", cli: null })).toMatch(/another tab/);
    expect(notReadyWords({ status: "paired", cli: { state: "signed-out" } })).toMatch(/Sign in/);
    expect(notReadyWords({ status: "paired", cli: { state: "missing" } })).toMatch(/Install/);
    for (const status of ["offline", "refused", "impostor", "connecting"]) expect(notReadyWords({ status, cli: null })!.split(" ").length).toBeLessThanOrEqual(20);
  });
});

describe("files and disks", () => {
  it.each<[unknown, { size: number; name: string; type?: string }, ImportProblem]>([
    ["Failed to parse file: Input has an unsupported or unrecognizable format.", { size: 40_000, name: "a.mp4" }, "broken"],
    ["Failed to parse file: x", { size: 0, name: "a.mp4" }, "empty"],
    [undefined, { size: 20, name: "notes.txt", type: "text/plain" }, "not-media"],
    [new DOMException("A requested file or directory could not be found at the time an operation was processed.", "NotFoundError"), { size: 9, name: "a.mp4" }, "gone"],
    ["Import failed: The requested file could not be read, typically due to permission problems", { size: 9, name: "a.mp4" }, "gone"],
    [new DOMException("x", "QuotaExceededError"), { size: 9, name: "a.mp4" }, "disk-full"],
    ["BRAW cannot be opened in a browser and the in-browser converter could not read this file.", { size: 9, name: "a.mov" }, "camera"],
  ])("%s", (raw, file, kind) => {
    expect(importProblem(raw, file)).toBe(kind);
    expect(importWords(kind)).not.toMatch(/parse|Input has|DOMException/);
  });

  it("knows a full disk from the browser and from the bridge", () => {
    expect(isDiskFull(new DOMException("", "QuotaExceededError"))).toBe(true);
    expect(isDiskFull(new Error("ENOSPC: no space left on device, write"))).toBe(true);
    expect(isDiskFull(new Error("The operation failed"))).toBe(false);
  });

  it("says why an export stopped, never its raw error", () => {
    expect(plainExportError(new DOMException("x", "QuotaExceededError"))).toMatch(/disk is full.*export again/);
    expect(plainExportError(new Error("Encountered full disk while opening backing store for indexedDB.open."))).toMatch(/disk is full/);
    expect(plainExportError(new Error("The operation could not be completed for a reason."))).toMatch(/Your edit is safe/);
    expect(plainExportError(new Error("Relink the original media before exporting: a clip."))).toMatch(/^Relink/);
    expect(exportProblem(new DOMException("x", "NotAllowedError"))).toBe("not-allowed");
    expect(plainExportError(new Error("This export is too large for an in-memory download. Choose a file location or enable browser storage and try again."))).toMatch(/file location/);
    expect(plainExportError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe("The export stopped before it finished. Your edit is safe. Try again.");
    expect(plainExportError(new Error("The previous export is still finishing. Please retry in a moment."))).toBe("The previous export is still finishing. Please retry in a moment.");
  });
});
