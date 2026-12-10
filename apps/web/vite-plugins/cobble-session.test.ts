import { describe, expect, it } from "vitest";
import { mayReadSession } from "./cobble-session";

const good = { "x-cobble": "1", "sec-fetch-site": "same-origin", host: "localhost:5173" };

describe("who may read the pairing token", () => {
  it("the editor page itself", () => expect(mayReadSession(good)).toBe(true));
  it.each([
    ["another site", { ...good, "sec-fetch-site": "cross-site" }],
    ["another port on this computer", { ...good, "sec-fetch-site": "same-site" }],
    ["a page opened by hand", { ...good, "sec-fetch-site": "none" }],
    ["a rebound name", { ...good, host: "evil.example:5173" }],
    ["a name that starts like localhost", { ...good, host: "localhost.evil.example" }],
    ["a request without the header", { ...good, "x-cobble": undefined }],
  ])("not %s", (_name, headers) => expect(mayReadSession(headers)).toBe(false));
});
