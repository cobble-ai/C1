import { BRIDGE_PORTS, DEFAULT_BRIDGE_PORT } from "@openreel/agent-bridge";

/**
 * The editor served from a web address, not `pnpm cobble` on this computer and not the desktop app. There the bridge
 * is one downloaded file the person runs, and every way to connect shows how (HostedSetup).
 * - Any http(s) address that isn't this computer is hosted.
 * - A production build served from this computer (`wrangler pages dev`, prompt 22's stranger test) is the same site, so
 *   it is hosted too. Only `pnpm cobble`'s dev server (VITE_COBBLE=1) and the e2e builds are local.
 * VITE_COBBLE_HOSTED=1 forces it on at build time (tests on 127.0.0.1), =0 forces it off.
 */
export function hostedEditor(
  location: Pick<Location, "protocol" | "hostname"> = window.location,
  env: Record<string, unknown> = import.meta.env ?? {},
): boolean {
  if (env.VITE_COBBLE === "1") return false;
  if (env.VITE_COBBLE_HOSTED === "1") return true;
  if (env.VITE_COBBLE_HOSTED === "0") return false;
  // The desktop app loads from its own scheme.
  if (location.protocol !== "https:" && location.protocol !== "http:") return false;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return true;
  return env.PROD === true && env.VITE_OPENREEL_E2E !== "1";
}

export const BRIDGE_FILE = "cobble-bridge.mjs";
export const BRIDGE_URL = `/bridge/${BRIDGE_FILE}`;
export const BRIDGE_SHA_URL = "/bridge/SHA256.txt";
export const CLAUDE_CODE_INSTALL_URL = "https://code.claude.com/docs/en/setup";
export const NODE_URL = "https://nodejs.org/en/download";

/**
 * The one command, for macOS / Linux (Terminal) and Windows (PowerShell), run in the folder the file was saved to.
 * The token goes in the environment, never on the command line (it would show in the process list).
 */
export function bridgeCommands(options: { token: string; origin: string; port?: number }): { unix: string; windows: string } {
  const port = options.port && options.port !== DEFAULT_BRIDGE_PORT ? ` --port ${options.port}` : "";
  const flags = `--editor-origin ${options.origin}${port}`;
  return {
    unix: `cd ~/Downloads && COBBLE_BRIDGE_TOKEN=${options.token} node ${BRIDGE_FILE} ${flags}`,
    windows: `cd "$HOME\\Downloads"; $env:COBBLE_BRIDGE_TOKEN="${options.token}"; node .\\${BRIDGE_FILE} ${flags}`,
  };
}

export type BrowserKind = "chrome" | "edge" | "chromium" | "safari" | "firefox" | "other";

/** Which browser this is. Chrome and Edge can reach the bridge (after a permission prompt); Safari blocks it. */
export function browserKind(nav: Pick<Navigator, "userAgent"> & { userAgentData?: { brands?: Array<{ brand: string }> } } = navigator): BrowserKind {
  const brands = nav.userAgentData?.brands?.map((entry) => entry.brand) ?? [];
  if (brands.includes("Microsoft Edge")) return "edge";
  if (brands.includes("Google Chrome")) return "chrome";
  if (brands.includes("Chromium")) return "chromium";
  const ua = nav.userAgent;
  if (/Edg\//.test(ua)) return "edge";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Chrome\//.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari";
  return "other";
}

export const browserCanReachBridge = (kind: BrowserKind): boolean => kind === "chrome" || kind === "edge" || kind === "chromium";

/** Chrome's permission for a site to reach this computer: "granted", "denied" or "prompt" (also when unknown). */
export async function loopbackPermission(): Promise<"granted" | "denied" | "prompt"> {
  try {
    const status = await navigator.permissions.query({ name: "loopback-network" as PermissionName });
    return status.state;
  } catch {
    // Older Chrome does not know the name; never query the legacy "local-network-access" (it crashes older Chrome).
    return "prompt";
  }
}

/**
 * Ask Chrome for the permission from a click: a first request to the bridge from a user gesture is what brings up
 * its prompt. Any answer (even a refusal from the bridge) means the page reached this computer.
 */
export async function reachBridge(port: number): Promise<boolean> {
  try {
    // no-cors: the bridge's answer (a 404 with CORP cross-origin) need not be readable, only reached.
    await fetch(`http://127.0.0.1:${port}/`, { mode: "no-cors", targetAddressSpace: "loopback", cache: "no-store" } as RequestInit);
    return true;
  } catch {
    return false;
  }
}

/** Whether any bridge answers: on the port the address names, or on any a bridge starts on. */
export const reachAnyBridge = async (port: number): Promise<boolean> =>
  (await Promise.all((port === DEFAULT_BRIDGE_PORT ? BRIDGE_PORTS : [port]).map(reachBridge))).some(Boolean);

/** Where connecting has got to, in the order a person meets it (prompt 22). */
export type ConnectStep = "waiting" | "looking" | "missing" | "signed-out" | "outdated" | "connected";

/** After this long on "Waiting for the bridge…" or "looking for Claude Code…", say what is missing instead. */
export const CONNECT_STUCK_MS = 20_000;

/** The one line that installs Claude Code, from its official page. */
export const CLAUDE_INSTALL_LINE = "curl -fsSL https://claude.ai/install.sh | bash";

export function connectStep(facts: {
  status: string;
  agents: readonly string[];
  outdated?: boolean;
  cli: { state: string } | null;
}): ConnectStep {
  if (facts.status !== "paired") return "waiting";
  if (facts.outdated) return "outdated";
  if (facts.agents.length > 0 || facts.cli?.state === "ready") return "connected";
  if (facts.cli?.state === "missing") return "missing";
  if (facts.cli?.state === "signed-out") return "signed-out";
  return "looking";
}

/** The command as the page shows it: the pairing token is never in the page's text, only in what Copy puts on the clipboard. */
export function maskToken(command: string, token: string): string {
  return token ? command.split(token).join("••••••") : command;
}
