import { bridgeTools } from "./tools";

/** The bridge's package version. A test keeps it equal to package.json. */
export const BRIDGE_PACKAGE_VERSION = "0.1.0";

/** cyrb53: a small, fast string hash that gives the same answer in the browser and in Node. */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** The stamp for a list of tool names and a version: the same list (in any order) gives the same stamp. */
export function stampOf(toolNames: readonly string[], version: string = BRIDGE_PACKAGE_VERSION): string {
  return `${version}+${hash([...new Set(toolNames)].sort().join(","))}`;
}

/**
 * The bridge's build stamp, sent to the editor when it pairs. The editor works out its own from the same source, so
 * any change to the tools the bridge allows makes an older bridge "out of date".
 */
export function bridgeStamp(): string {
  return stampOf(bridgeTools.map((tool) => tool.name));
}
