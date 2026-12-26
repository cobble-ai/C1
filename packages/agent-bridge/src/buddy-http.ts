import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { Buddy } from "./buddy";
import type { IgService } from "./ig-http";

/**
 * The editor's calls to the buddy (prompt 26). The caller has checked the socket, the Host, the Origin and the token.
 *
 *   GET  /buddy/status                      saved creators, what was found, today's count, whether it stopped
 *   POST /buddy/creators { add, name? }     save a creator (a profile link or @handle); makes no request
 *   POST /buddy/creators { remove }         remove one, with everything kept about them
 *   POST /buddy/creators { own, yes }       their own account, or not ("Is this you?")
 *   POST /buddy/check                       one check now, within the day's limits; answers when it is done
 *   POST /buddy/used     { codes }          these reels were read: their videos go, the numbers stay
 *   POST /buddy/forget                      delete everything the buddy kept
 */
export const BUDDY_PREFIX = "/buddy/";

/** The buddy beside the bridge's Instagram client. COBBLE_BUDDY_DIR moves its folder (tests). */
export function buddyFor(instagram: IgService, home: string, options: { busy?: () => boolean; open?: () => boolean; env?: NodeJS.ProcessEnv } = {}): Buddy {
  const env = options.env ?? process.env;
  return new Buddy({ dir: env.COBBLE_BUDDY_DIR || join(home, ".cobble", "buddy"), client: instagram.client, busy: options.busy, open: options.open });
}

export async function handleBuddy(req: IncomingMessage, res: ServerResponse, buddy: Buddy): Promise<void> {
  const origin = req.headers.origin;
  const cors: Record<string, string> = origin ? { "access-control-allow-origin": origin, vary: "Origin", "cross-origin-resource-policy": "cross-origin" } : {};
  const answer = (status: number, value: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...cors });
    res.end(JSON.stringify(value));
  };
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      ...cors, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, authorization", "access-control-max-age": "600",
      ...(req.headers["access-control-request-private-network"] === "true" ? { "access-control-allow-private-network": "true" } : {}),
    });
    res.end();
    return;
  }
  const path = (req.url ?? "/").split("?")[0];
  try {
    if (req.method === "GET" && path === "/buddy/status") return answer(200, await buddy.status());
    if (req.method !== "POST") return answer(404, { error: "There is no such call." });
    let raw = "";
    for await (const chunk of req) {
      raw += String(chunk);
      if (raw.length > 64 * 1024) return answer(413, { error: "That request is too big." });
    }
    const input = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    if (path === "/buddy/creators") {
      if (typeof input.remove === "string") {
        const gone = await buddy.removeCreator(input.remove);
        return answer(gone ? 200 : 404, gone ? await buddy.status() : { error: "That creator isn't saved." });
      }
      if (typeof input.own === "string") {
        const known = await buddy.markOwn(input.own, input.yes === true);
        return answer(known ? 200 : 404, known ? await buddy.status() : { error: "That creator isn't saved." });
      }
      const added = await buddy.addCreator(typeof input.add === "string" ? input.add.slice(0, 300) : "", typeof input.name === "string" ? input.name : "");
      return "error" in added ? answer(400, added) : answer(200, await buddy.status());
    }
    if (path === "/buddy/check") {
      const run = await buddy.run("asked");
      return answer(200, { run, status: await buddy.status() });
    }
    if (path === "/buddy/used") {
      await buddy.markUsed((Array.isArray(input.codes) ? input.codes : []).filter((code): code is string => typeof code === "string").slice(0, 100));
      return answer(200, await buddy.status());
    }
    if (path === "/buddy/forget") {
      await buddy.forget();
      return answer(200, await buddy.status());
    }
    answer(404, { error: "There is no such call." });
  } catch {
    answer(500, { error: "Cobble's bridge could not do that." });
  }
}
