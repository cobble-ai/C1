import { describe, expect, it } from "vitest";
import { DEFAULT_BRIDGE_PORT } from "./protocol";
import { parseEditorOrigin, parseStandaloneArgs, UsageError } from "./standalone-args";

describe("the editor's address", () => {
  it("takes an https origin, the way a browser writes it", () => {
    expect(parseEditorOrigin("https://cobble.pages.dev")).toBe("https://cobble.pages.dev");
    expect(parseEditorOrigin("https://cobble.pages.dev/")).toBe("https://cobble.pages.dev");
    expect(parseEditorOrigin("  https://Cobble.Pages.Dev:8443 ")).toBe("https://cobble.pages.dev:8443");
    expect(parseEditorOrigin("https://cobble.pages.dev:443")).toBe("https://cobble.pages.dev");
  });
  it("takes http only on this computer", () => {
    expect(parseEditorOrigin("http://localhost:4173")).toBe("http://localhost:4173");
    expect(parseEditorOrigin("http://127.0.0.1:4173")).toBe("http://127.0.0.1:4173");
    expect(() => parseEditorOrigin("http://cobble.pages.dev")).toThrow(/only https:\/\/ is allowed, except for localhost/);
    expect(() => parseEditorOrigin("http://192.168.1.10:4173")).toThrow(UsageError);
  });
  it("refuses wildcards, paths, queries, credentials and anything that is not a web address", () => {
    for (const bad of ["*", "https://*.pages.dev", "https://cobble.pages.dev/*", "*://cobble.pages.dev"]) expect(() => parseEditorOrigin(bad)).toThrow(/wildcards/);
    for (const bad of ["https://cobble.pages.dev/editor", "https://cobble.pages.dev/?x=1", "https://cobble.pages.dev#a", "https://cobble.pages.dev//"]) expect(() => parseEditorOrigin(bad)).toThrow(/no path/);
    expect(() => parseEditorOrigin("https://me:pw@cobble.pages.dev")).toThrow(/user name/);
    for (const bad of ["cobble.pages.dev", "", "null", "file:///x", "app://openreel", "ftp://cobble.pages.dev", "javascript:alert(1)"]) expect(() => parseEditorOrigin(bad)).toThrow(UsageError);
  });
  it("ends every refusal with what to do", () => {
    expect(() => parseEditorOrigin("http://evil.example")).toThrow(/Copy the command from the setup screen in Cobble/);
  });
});

describe("the command line", () => {
  it("refuses to start with no editor address", () => {
    expect(() => parseStandaloneArgs([])).toThrow(/--editor-origin[\s\S]*setup screen/);
    expect(() => parseStandaloneArgs(["--port", "48001"])).toThrow(/--editor-origin/);
    expect(() => parseStandaloneArgs(["--editor-origin", ","])).toThrow(/--editor-origin/);
  });
  it("takes --editor-origin more than once, and with commas, and only those", () => {
    expect(parseStandaloneArgs(["--editor-origin", "https://a.example", "--editor-origin=https://b.example,https://c.example", "--editor-origin", "https://a.example/"])).toEqual({
      kind: "serve", origins: ["https://a.example", "https://b.example", "https://c.example"], port: DEFAULT_BRIDGE_PORT, tokenFile: undefined,
    });
  });
  it("refuses the whole command when one address is bad", () => {
    expect(() => parseStandaloneArgs(["--editor-origin", "https://a.example", "--editor-origin", "*"])).toThrow(/wildcards/);
  });
  it("takes a port and a token file", () => {
    expect(parseStandaloneArgs(["--editor-origin", "https://a.example", "--port", "48123", "--token-file", "C:\\Users\\Ada Lovelace\\token.txt"])).toEqual({ kind: "serve", origins: ["https://a.example"], port: 48123, portAsked: true, tokenFile: "C:\\Users\\Ada Lovelace\\token.txt" });
    for (const bad of ["0", "65536", "abc", "12.5", "-1"]) expect(() => parseStandaloneArgs(["--editor-origin", "https://a.example", "--port", bad])).toThrow(/--port/);
    expect(() => parseStandaloneArgs(["--editor-origin"])).toThrow(/needs a value/);
  });
  it("refuses --token, which would put it in the process list", () => {
    expect(() => parseStandaloneArgs(["--token", "x".repeat(40), "--editor-origin", "https://a.example"])).toThrow(/--token is not accepted/);
    expect(() => parseStandaloneArgs(["--token=abc", "--editor-origin", "https://a.example"])).toThrow(/--token is not accepted/);
  });
  it("refuses an option it does not know", () => {
    expect(() => parseStandaloneArgs(["--editor-origin", "https://a.example", "--host", "0.0.0.0"])).toThrow(/Unknown option "--host"/);
  });
  it("knows its subcommands", () => {
    expect(parseStandaloneArgs(["connector"])).toEqual({ kind: "connector" });
    expect(parseStandaloneArgs(["--check"])).toEqual({ kind: "check" });
    expect(parseStandaloneArgs(["--version"])).toEqual({ kind: "check" });
  });
});
