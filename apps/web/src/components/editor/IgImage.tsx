import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { igThumb } from "../../services/instagram/ig-api";

const paired = () => getBridgeSnapshot().status === "paired";

/**
 * A picture from Instagram, fetched through the person's bridge (prompt 19): never hotlinked. Until it arrives, or if it
 * never does, only `children` show (an icon, or nothing). Asked for again once the bridge is there.
 */
export function IgImage({ url, className, alt = "", children }: { url: string | undefined; className?: string; alt?: string; children?: ReactNode }) {
  const [got, setGot] = useState<{ url: string; src: string } | null>(null);
  const ready = useSyncExternalStore(subscribeBridge, paired, paired);
  const src = got && got.url === url ? got.src : null;
  useEffect(() => {
    if (!url || src) return;
    let live = true;
    igThumb(url).then((next) => { if (live) setGot({ url, src: next }); }, () => undefined);
    return () => { live = false; };
  }, [url, ready, src]);
  return src ? <img src={src} alt={alt} className={className} draggable={false} /> : <span className={className} aria-hidden>{children}</span>;
}
