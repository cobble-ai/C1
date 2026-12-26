import { getBridgeSnapshot, subscribeBridge } from "./client";

/** A dropped connection gets this long to come back before what it took down says so. */
export const DROP_GRACE_MS = 2_500;

/**
 * Calls back once the paired bridge has been gone for a moment. The bridge stops its runs when the editor's
 * connection drops, so whoever waits for a run would otherwise wait for ever.
 */
export function onBridgeGone(gone: () => void): () => void {
  let paired = getBridgeSnapshot().status === "paired";
  let timer = 0;
  const off = subscribeBridge(() => {
    const now = getBridgeSnapshot().status === "paired";
    if (paired && !now) {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { if (getBridgeSnapshot().status !== "paired") gone(); }, DROP_GRACE_MS);
    }
    paired = now;
  });
  return () => { off(); window.clearTimeout(timer); };
}
