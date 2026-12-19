import { describe, expect, it } from "vitest";
import { cliArgs, detectCli } from "./agent-runs";
import { envValue, escapeCmdCommand, parseNpmShim, quoteForCmd, resolveCommands, searchPath, spawnPlan, type CommandHost } from "./cli-command";

/** A Windows computer on paper: its files, its environment. Nothing here touches the real disk. */
function windowsHost(files: Record<string, string>, env: NodeJS.ProcessEnv): CommandHost {
  const lower = new Map(Object.entries(files).map(([path, text]) => [path.toLowerCase(), text]));
  return {
    platform: "win32",
    env,
    home: envValue(env, "USERPROFILE") ?? "C:\\Users\\Default",
    isFile: (path) => lower.has(path.toLowerCase()),
    readFile: (path) => {
      const text = lower.get(path.toLowerCase());
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
    execPath: "C:\\Program Files\\nodejs\\node.exe",
  };
}

// What cmd-shim writes for a package whose bin is a script, and for one whose bin is a binary.
const NODE_SHIM = [
  "@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "",
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ") ELSE (", '  SET "_prog=node"', "  SET PATHEXT=%PATHEXT:;.JS;=;%", ")", "",
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
].join("\r\n");
const EXE_SHIM = ["@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*'].join("\r\n");
const OLD_SHIM = '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n) ELSE (\r\n  node  "%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n)';

const USER = "C:\\Users\\Ada Lovelace";
const APPDATA = `${USER}\\AppData\\Roaming`;

describe("finding the agent on Windows", () => {
  it("searches PATH (with spaces and quotes) with PATHEXT, in order", () => {
    const host = windowsHost(
      { "C:\\Program Files\\Tools\\claude.CMD": NODE_SHIM, "C:\\bin\\claude.exe": "", "C:\\bin\\claude.cmd": NODE_SHIM },
      { Path: '"C:\\Program Files\\Tools";C:\\bin;;', PATHEXT: ".COM;.EXE;.BAT;.CMD" },
    );
    expect(searchPath("claude", host)).toEqual(["C:\\Program Files\\Tools\\claude.cmd", "C:\\bin\\claude.exe", "C:\\bin\\claude.cmd"]);
  });

  it("uses a default PATHEXT when none is set, and none of PATH's empty entries", () => {
    const host = windowsHost({ "D:\\x\\claude.bat": "" }, { PATH: "D:\\x" });
    expect(searchPath("claude", host)).toEqual(["D:\\x\\claude.bat"]);
  });

  it("finds the native installer's claude.exe under USERPROFILE and npm's claude.cmd under APPDATA when PATH has neither", () => {
    const files = { [`${USER}\\.local\\bin\\claude.exe`]: "", [`${APPDATA}\\npm\\claude.cmd`]: NODE_SHIM, [`${APPDATA}\\npm\\codex.cmd`]: OLD_SHIM };
    const host = windowsHost(files, { PATH: "C:\\Windows\\System32", USERPROFILE: USER, APPDATA, HOME: "/not/used" });
    expect(resolveCommands("claude", host)).toEqual([`${USER}\\.local\\bin\\claude.exe`, `${APPDATA}\\npm\\claude.cmd`]);
    expect(resolveCommands("codex", host)).toEqual([`${APPDATA}\\npm\\codex.cmd`]);
    // No APPDATA: it is under the profile.
    expect(resolveCommands("claude", windowsHost(files, { USERPROFILE: USER }))).toEqual([`${USER}\\.local\\bin\\claude.exe`, `${APPDATA}\\npm\\claude.cmd`]);
  });

  it("lists nothing when nothing is installed", () => {
    expect(resolveCommands("claude", windowsHost({}, { PATH: "C:\\bin", USERPROFILE: USER }))).toEqual([]);
  });

  it("reads environment names in any case", () => {
    expect(envValue({ Path: "a" }, "PATH")).toBe("a");
    expect(envValue({ PATH: "b" }, "PATH")).toBe("b");
    expect(envValue({}, "PATH")).toBeUndefined();
  });
});

describe("npm shims", () => {
  const shim = `${APPDATA}\\npm\\claude.cmd`;
  it("finds the script a cmd-shim runs", () => {
    expect(parseNpmShim(NODE_SHIM, shim)).toEqual({ kind: "node", target: `${APPDATA}\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js` });
    expect(parseNpmShim(OLD_SHIM, `${APPDATA}\\npm\\codex.cmd`)).toEqual({ kind: "node", target: `${APPDATA}\\npm\\node_modules\\@openai\\codex\\bin\\codex.js` });
  });
  it("finds the binary a cmd-shim runs", () => {
    expect(parseNpmShim(EXE_SHIM, shim)).toEqual({ kind: "exe", target: `${APPDATA}\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe` });
  });
  it("is not fooled by a batch file that is not a shim", () => {
    expect(parseNpmShim("@echo off\r\nC:\\tools\\claude-real.exe %*", "C:\\tools\\claude.cmd")).toBeNull();
    expect(parseNpmShim('@"%~dp0\\node.exe" %*', "C:\\x\\claude.cmd")).toBeNull();
  });
});

describe("quoteForCmd", () => {
  it("quotes and escapes once for a plain command line", () => {
    expect(quoteForCmd("plain", false)).toBe('^"plain^"');
    expect(quoteForCmd("two words", false)).toBe('^"two^ words^"');
    expect(quoteForCmd("", false)).toBe('^"^"');
  });
  it("escapes an embedded quote and the backslashes before it, and trailing backslashes", () => {
    expect(quoteForCmd('say "hi"', false)).toBe('^"say^ \\^"hi\\^"^"');
    expect(quoteForCmd('a\\"b', false)).toBe('^"a\\\\\\^"b^"');
    expect(quoteForCmd("C:\\dir\\", false)).toBe('^"C:\\dir\\\\^"');
    expect(quoteForCmd("C:\\dir\\file", false)).toBe('^"C:\\dir\\file^"');
  });
  it("escapes every cmd.exe metacharacter: ^ & | < > % ! ( ) and the rest", () => {
    expect(quoteForCmd("a^b&c|d<e>f", false)).toBe('^"a^^b^&c^|d^<e^>f^"');
    expect(quoteForCmd("%PATH%!x!", false)).toBe('^"^%PATH^%^!x^!^"');
    expect(quoteForCmd("(a);b,c", false)).toBe('^"^(a^)^;b^,c^"');
  });
  it("escapes twice for a .cmd, which reads its arguments once more", () => {
    expect(quoteForCmd("a&b")).toBe('^^^"a^^^&b^^^"');
    expect(quoteForCmd("50%")).toBe('^^^"50^^^%^^^"');
  });
  it("refuses a line break instead of cutting it", () => {
    expect(() => quoteForCmd("one\ntwo")).toThrow(/line break/);
    expect(() => quoteForCmd("one\rtwo")).toThrow(/line break/);
  });
  it("escapes the command's spaces without quoting it", () => {
    expect(escapeCmdCommand("C:\\Program Files (x86)\\x\\claude.cmd")).toBe("C:\\Program^ Files^ ^(x86^)\\x\\claude.cmd");
  });
});

describe("how a command is started", () => {
  const args = ["-p", "--mcp-config", `${USER}\\AppData\\Local\\Temp\\cobble-run-x\\mcp.json`, "--tools", ""];
  it("starts an npm shim's script with this node and no shell", () => {
    const shim = `${APPDATA}\\npm\\claude.cmd`;
    const host = windowsHost({ [shim]: NODE_SHIM }, {});
    expect(spawnPlan(shim, args, host)).toEqual({ file: "C:\\Program Files\\nodejs\\node.exe", args: [`${APPDATA}\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js`, ...args], via: "node" });
  });
  it("starts an npm shim's binary directly", () => {
    const shim = `${APPDATA}\\npm\\claude.cmd`;
    expect(spawnPlan(shim, args, windowsHost({ [shim]: EXE_SHIM }, {}))).toEqual({ file: `${APPDATA}\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`, args, via: "exe" });
  });
  it("starts an .exe directly, with its arguments as they are", () => {
    const exe = `${USER}\\.local\\bin\\claude.exe`;
    expect(spawnPlan(exe, args, windowsHost({ [exe]: "" }, {}))).toEqual({ file: exe, args, via: "direct" });
  });
  it("runs any other .cmd through cmd.exe, every argument escaped", () => {
    const cmd = "C:\\My Tools\\claude.cmd";
    const plan = spawnPlan(cmd, ["--version", "a b"], windowsHost({ [cmd]: "@echo off\r\nC:\\real\\claude.exe %*" }, { ComSpec: "C:\\Windows\\system32\\cmd.exe" }));
    expect(plan).toEqual({ file: "C:\\Windows\\system32\\cmd.exe", args: ["/d", "/s", "/c", '"C:\\My^ Tools\\claude.cmd ^^^"--version^^^" ^^^"a^^^ b^^^""'], windowsVerbatimArguments: true, via: "cmd" });
  });
  it("runs a script by this node on Windows, and leaves every command alone elsewhere", () => {
    expect(spawnPlan("C:\\x\\fake-agent.mjs", ["--version"], windowsHost({}, {})).file).toBe("C:\\Program Files\\nodejs\\node.exe");
    const mac: CommandHost = { ...windowsHost({}, {}), platform: "darwin" };
    expect(spawnPlan("/usr/local/bin/claude", args, mac)).toEqual({ file: "/usr/local/bin/claude", args, via: "direct" });
  });
});

describe("the run's command", () => {
  const base = { mcpConfig: "C:\\Users\\Ada Lovelace\\Temp\\mcp.json", connector: "C:\\Users\\Ada Lovelace\\Downloads\\cobble-bridge.mjs", sessionFile: "/s.json", key: "k", system: "SYS\nmany lines", prompt: "Do it" };
  it("gives Claude Code the instructions as a file when there is one", () => {
    const { args } = cliArgs("claude", { ...base, systemFile: "C:\\Users\\Ada Lovelace\\Temp\\system-prompt.md" });
    expect(args[args.indexOf("--append-system-prompt-file") + 1]).toBe("C:\\Users\\Ada Lovelace\\Temp\\system-prompt.md");
    expect(args).not.toContain("--append-system-prompt");
    expect(args.some((arg) => arg.includes("\n"))).toBe(false);
    // Without one, as before.
    const inline = cliArgs("claude", base).args;
    expect(inline[inline.indexOf("--append-system-prompt") + 1]).toBe("SYS\nmany lines");
  });
  it("passes the connector's own arguments to Codex too", () => {
    const { args } = cliArgs("codex", { ...base, connectorArgs: ["connector"] });
    expect(args).toContain('mcp_servers.cobble.args=["C:\\\\Users\\\\Ada Lovelace\\\\Downloads\\\\cobble-bridge.mjs","connector"]');
  });
  it("detects a Windows CLI from the host it is given (no real Windows needed)", async () => {
    // No such files on this computer: nothing is found, and nothing is run.
    const host = windowsHost({}, { PATH: "C:\\none", USERPROFILE: USER });
    expect((await detectCli(host.env, host)).status).toEqual({ type: "agent-cli", state: "missing" });
  });
});
