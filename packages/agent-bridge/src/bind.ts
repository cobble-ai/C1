import { BRIDGE_HOST } from "./protocol";

/** The companion listens on loopback only. A public or wildcard host is a bug, not a configuration. */
export function assertLoopbackHost(host: string): void {
  if (host !== BRIDGE_HOST) {
    throw new Error(
      `Agent bridge refuses to listen on ${host}. It only binds to ${BRIDGE_HOST}.`,
    );
  }
}

export function isLoopbackAddress(address: string | undefined): boolean {
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}
