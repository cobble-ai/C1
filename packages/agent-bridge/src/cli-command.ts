import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import type { AgentCliKind } from "./protocol";

/**
 * Finding and starting the person's own agent CLI on each platform.
 *
 * On Windows a bare `execFile("claude")` does not find `claude.cmd`, and since
 * Node 18.20.2 / 20.12.2 (CVE-2024-27980) a `.cmd` or `.bat` cannot be spawned
 * without a shell. So commands are resolved here (PATH with PATHEXT, plus the
 * places the installers use), an npm shim is read and its target started with
 * no shell at all, and only an unknown `.cmd` goes through cmd.exe, with every
 * argument escaped for it.
 */

export interface CommandHost {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** The user's home folder (USERPROFILE on Windows). */
  home: string;
  /** Whether a file exists there and can be run. */
  isFile(path: string): boolean;
  readFile(path: string): string;
  /** The node that runs this companion. */
  execPath: string;
}

export function defaultHost(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): CommandHost {
  return {
    platform,
    env,
    home: platform === "win32" ? envValue(env, "USERPROFILE") || homedir() : env.HOME || homedir(),
    isFile(path) {
      try {
        if (!statSync(path).isFile()) return false;
        if (platform !== "win32") accessSync(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    },
    readFile: (path) => readFileSync(path, "utf8"),
    execPath: process.execPath,
  };
}

/** Windows environment names are not case sensitive; an object passed in may spell them either way. */
export function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

/** Every file PATH finds for a name, in PATH order (with PATHEXT on Windows). */
export function searchPath(name: string, host: CommandHost): string[] {
  const windows = host.platform === "win32";
  const path = windows ? win32 : posix;
  const dirs = (envValue(host.env, "PATH") ?? "").split(windows ? ";" : ":").map((dir) => dir.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
  const exts = windows ? (envValue(host.env, "PATHEXT") || DEFAULT_PATHEXT).split(";").map((ext) => ext.trim()).filter(Boolean) : [""];
  const found: string[] = [];
  for (const dir of dirs) {
    for (const ext of exts) {
      const file = path.join(dir, name + ext.toLowerCase());
      if (host.isFile(file) && !found.includes(file)) found.push(file);
    }
  }
  return found;
}

/** Where each CLI's installers put it, after whatever PATH finds. */
export function installPlaces(name: AgentCliKind, host: CommandHost): string[] {
  if (host.platform === "win32") {
    const appData = envValue(host.env, "APPDATA") || win32.join(host.home, "AppData", "Roaming");
    // The native installer: %USERPROFILE%\.local\bin\claude.exe (code.claude.com/docs/en/setup). npm: %APPDATA%\npm\<name>.cmd.
    return [win32.join(host.home, ".local", "bin", `${name}.exe`), win32.join(appData, "npm", `${name}.cmd`), win32.join(appData, "npm", `${name}.exe`)];
  }
  return [posix.join(host.home, ".local/bin", name), `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, posix.join(host.home, ".npm-global/bin", name)];
}

/** The commands to try for one CLI, first PATH, then the install places; each only once. */
export function resolveCommands(name: AgentCliKind, host: CommandHost): string[] {
  const found = searchPath(name, host);
  for (const place of installPlaces(name, host)) if (!found.includes(place) && host.isFile(place)) found.push(place);
  return found;
}

/**
 * The program an npm `.cmd` shim runs (cmd-shim writes `"%dp0%\node_modules\…\cli.js" %*`, or the same with an
 * `.exe` for a package that ships a binary). Null when the file is not such a shim.
 */
export function parseNpmShim(text: string, shimPath: string): { kind: "node" | "exe"; target: string } | null {
  const targets = [...text.matchAll(/"(?:%~dp0|%dp0%)\\?([^"%\r\n]+?\.(js|cjs|mjs|exe))"/gi)]
    .map((match) => ({ rel: match[1], ext: match[2].toLowerCase() }))
    .filter((target) => win32.basename(target.rel).toLowerCase() !== "node.exe");
  const last = targets.at(-1);
  if (!last) return null;
  return { kind: last.ext === "exe" ? "exe" : "node", target: win32.resolve(win32.dirname(shimPath), last.rel) };
}

/** cmd.exe's special characters (cross-spawn's list). Each is escaped with ^. */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/**
 * One argument for a command line that cmd.exe reads and that then runs a `.cmd`/`.bat` (which reads its `%*` once
 * more, so the metacharacters are escaped twice). The quoting inside is the one programs' argv parsers expect
 * (backslashes before a quote doubled, the quote as \"). A line break cannot pass through cmd.exe at all, so it is
 * refused rather than cut.
 */
export function quoteForCmd(arg: string, doubleEscape = true): string {
  if (/[\r\n]/.test(arg)) throw new Error("A line break cannot be passed through cmd.exe.");
  let quoted = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  quoted = `"${quoted}"`.replace(CMD_META, "^$1");
  return doubleEscape ? quoted.replace(CMD_META, "^$1") : quoted;
}

/** The command itself on such a line: unquoted, every special character (spaces included) escaped once. */
export function escapeCmdCommand(command: string): string {
  if (/[\r\n]/.test(command)) throw new Error("A line break cannot be passed through cmd.exe.");
  return command.replace(CMD_META, "^$1");
}

export interface SpawnPlan {
  file: string;
  args: string[];
  /** Only for cmd.exe: the line is already quoted and escaped. */
  windowsVerbatimArguments?: boolean;
  /** How it is started, for --check: "direct", "node" (an npm shim's script, or a .js), "exe" (an npm shim's binary) or "cmd". */
  via: "direct" | "node" | "exe" | "cmd";
}

/** How to start `command args` with no shell, or through cmd.exe only when nothing else can run it. */
export function spawnPlan(command: string, args: string[], host: CommandHost): SpawnPlan {
  if (host.platform !== "win32") return { file: command, args, via: "direct" };
  const ext = win32.extname(command).toLowerCase();
  // A script (the test agent) is run by this node; Windows cannot run it by name.
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return { file: host.execPath, args: [command, ...args], via: "node" };
  if (ext !== ".cmd" && ext !== ".bat") return { file: command, args, via: "direct" };
  let shim: ReturnType<typeof parseNpmShim> = null;
  try {
    shim = parseNpmShim(host.readFile(command), command);
  } catch {
    shim = null;
  }
  if (shim?.kind === "node") return { file: host.execPath, args: [shim.target, ...args], via: "node" };
  if (shim?.kind === "exe") return { file: shim.target, args, via: "exe" };
  const line = [escapeCmdCommand(command), ...args.map((arg) => quoteForCmd(arg))].join(" ");
  return { file: envValue(host.env, "ComSpec") || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], windowsVerbatimArguments: true, via: "cmd" };
}
