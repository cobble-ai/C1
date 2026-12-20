import { useEffect, useState } from "react";
import { igThumb } from "../../services/instagram/ig-api";

/**
 * A picture from Instagram, fetched through the person's bridge (prompt 19): never hotlinked. Nothing shows until it
 * arrives, or if it never does.
 */
export function IgImage({ url, className, alt = "" }: { url: string | undefined; className?: string; alt?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    if (url) igThumb(url).then((next) => { if (live) setSrc(next); }, () => undefined);
    return () => { live = false; };
  }, [url]);
  return src ? <img src={src} alt={alt} className={className} draggable={false} /> : <span className={className} aria-hidden />;
}
