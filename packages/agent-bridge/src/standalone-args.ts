import { DEFAULT_BRIDGE_PORT } from "./protocol";

/**
 * The command line of the one-file bridge (cobble-bridge.mjs) that a hosted editor tells the person to run. Pure, so
 * it is tested without starting anything.
 */

export const SETUP_HINT = "Copy the command from the setup screen in Cobble and run it again.";

export type StandaloneCommand =
  | { kind: "connector" }
  | { kind: "check" }
  | { kind: "serve"; origins: string[]; port: number; /** The person chose it: no other is tried. */ portAsked?: boolean; tokenFile?: string };

export class UsageError extends Error {}

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * One editor address, as an origin: https, or http only on this computer. Nothing else: no `*`, no path, no query,
 * no user name. The value is compared with the browser's Origin header exactly, so it is given back the way a
 * browser writes it.
 */
export function parseEditorOrigin(raw: string): string {
  const value = raw.trim();
  const refuse = (why: string): never => {
    throw new UsageError(`"${value}" is not an editor address Cobble's bridge can accept: ${why} ${SETUP_HINT}`);
  };
  if (!value) refuse("it is empty.");
  if (value.includes("*")) refuse("wildcards are not allowed; give the exact address.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return refuse("it is not a web address.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") refuse("it must start with https://.");
  if (url.protocol === "http:" && !isLocalHost(url.hostname)) refuse("only https:// is allowed, except for localhost.");
  if (url.username || url.password) refuse("it must not contain a user name or password.");
  // new URL drops a lone "/" into pathname "/"; anything more is a path.
  const rest = value.replace(/^[a-z]+:\/\/[^/?#]*/i, "");
  if (rest !== "" && rest !== "/") refuse("it must be only the address, with no path after it.");
  if (url.search || url.hash) refuse("it must be only the address, with no path after it.");
  return url.origin;
}

function value(argv: string[], at: number, name: string): string {
  const next = argv[at + 1];
  if (next === undefined || next.startsWith("--")) throw new UsageError(`${name} needs a value. ${SETUP_HINT}`);
  return next;
}

export function parseStandaloneArgs(argv: string[]): StandaloneCommand {
  if (argv[0] === "connector") return { kind: "connector" };
  if (argv.includes("--version") || argv.includes("--check")) return { kind: "check" };
  if (argv.some((arg) => arg === "--token" || arg.startsWith("--token="))) {
    // Anyone on this computer can read a command line (ps). Same rule as main.ts.
    throw new UsageError(
      "--token is not accepted: it puts the token in the process list.\n" +
        "Use the command from Cobble's setup screen, which sets COBBLE_BRIDGE_TOKEN, or --token-file <file>.",
    );
  }
  const origins: string[] = [];
  let port = DEFAULT_BRIDGE_PORT;
  let asked = false;
  let tokenFile: string | undefined;
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    const [flag, inline] = arg.startsWith("--") && arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    const take = () => {
      if (inline !== undefined) return inline;
      const next = value(argv, at, flag);
      at += 1;
      return next;
    };
    if (flag === "--editor-origin") {
      for (const part of take().split(",")) if (part.trim()) origins.push(parseEditorOrigin(part));
    } else if (flag === "--port") {
      const raw = take();
      port = Number(raw);
      asked = true;
      if (!/^\d+$/.test(raw) || !Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError("--port must be a whole number from 1 to 65535.");
    } else if (flag === "--token-file") {
      tokenFile = take();
    } else {
      throw new UsageError(`Unknown option "${arg}". ${SETUP_HINT}`);
    }
  }
  if (!origins.length) {
    throw new UsageError(`Cobble's bridge needs to know which editor may use it (--editor-origin). ${SETUP_HINT}`);
  }
  return { kind: "serve", origins: [...new Set(origins)], port, ...(asked ? { portAsked: true } : {}), tokenFile };
}
