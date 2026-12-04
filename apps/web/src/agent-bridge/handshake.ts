/**
 * The editor's half of the pairing handshake. Same as `proof` in
 * packages/agent-bridge/src/pairing.ts: HMAC-SHA256 over
 * `${role}|${editorNonce}|${companionNonce}`, keyed by the shared secret, as hex.
 * The token itself never leaves the page.
 */
const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function proof(key: string, role: "companion" | "editor" | "session", editorNonce: string, companionNonce: string): Promise<string> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", material, encoder.encode(`${role}|${editorNonce}|${companionNonce}`)));
}

export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Compare two hex strings without stopping at the first difference. */
export function sameHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}
