import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import { getMigrations } from "better-auth/db/migration";
import { isLocalhost, methodsOf, type SyncConfig } from "./config";
import { openDatabase, type Database } from "./db";
import { smtpMailer, type Mailer } from "./mailer";
import { RateLimiter, type Rule } from "./rate-limit";
import { HISTORY_MS, migrate, SyncStore } from "./store";
import { checkRecord, LIMITS, type SyncRecord } from "./validate";

/**
 * The sync server. It keeps three kinds of data per user (styles, trial sets, inspiration cards) and nothing else.
 *
 * Security, in the order a request meets it:
 * - CORS: only the configured editor origins get Access-Control-Allow-Origin, with credentials.
 * - CSRF: every state-changing request must carry an Origin that is the server itself or a configured editor
 *   origin, and every /v1 or state-changing /api/auth request must carry `X-Cobble-Sync: 1`. A custom header
 *   cannot be sent cross-site without a CORS preflight, which only the editor origins pass.
 * - Rate limits: asking for a code or starting OAuth, entering a code, and everything else, per address and per email.
 * - Sessions: Better Auth cookies, httpOnly, SameSite=Lax, Secure whenever the public address is not localhost.
 * - Every query is scoped by the session's user id; the client never names a user.
 */

export const SYNC_HEADER = "x-cobble-sync";
export const CODE_MINUTES = 10;
export const CODE_ATTEMPTS = 5;

export interface SyncServer {
  server: Server;
  db: Database;
  store: SyncStore;
  auth: ReturnType<typeof makeAuth>;
  listen(): Promise<string>;
  close(): Promise<void>;
  /** Runs the history purge once (it also runs every hour). */
  purge(now?: number): Promise<number>;
}

export interface Options {
  /** Replace the SMTP mailer (tests). */
  mailer?: Mailer;
  now?: () => number;
  /** How often the history purge runs. Default: hourly. */
  purgeEveryMs?: number;
}

function makeAuth(config: SyncConfig, db: Database, mailer: Mailer | undefined) {
  return betterAuth({
    appName: "Cobble",
    baseURL: config.publicURL,
    basePath: "/api/auth",
    secret: config.secret,
    database: db.native,
    trustedOrigins: config.editorOrigins,
    emailAndPassword: { enabled: false },
    socialProviders: {
      ...(config.google ? { google: { clientId: config.google.clientId, clientSecret: config.google.clientSecret, prompt: "select_account" as const } } : {}),
      ...(config.github ? { github: { clientId: config.github.clientId, clientSecret: config.github.clientSecret } } : {}),
    },
    plugins: mailer
      ? [
          emailOTP({
            otpLength: 6,
            expiresIn: CODE_MINUTES * 60,
            allowedAttempts: CODE_ATTEMPTS,
            storeOTP: "hashed",
            async sendVerificationOTP({ email, otp, type }) {
              if (type !== "sign-in") return;
              // Not awaited, so the reply takes the same time whether or not the address has an account.
              void mailer.sendCode(email, otp, CODE_MINUTES).catch((error: unknown) => console.error("[sync] could not send a code", error));
            },
          }),
        ]
      : [],
    // Limits are applied in front of every route instead (see rateLimit below), per address and per email.
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    session: { cookieCache: { enabled: false } },
    advanced: {
      cookiePrefix: "cobble",
      useSecureCookies: !isLocalhost(config.publicURL),
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax" },
    },
  });
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(text);
}

class TooLarge extends Error {}

async function readBody(req: IncomingMessage, cap: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > cap) throw new TooLarge();
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

const emailIn = (body: Buffer): string | undefined => {
  try {
    const value = (JSON.parse(body.toString("utf8")) as { email?: unknown }).email;
    return typeof value === "string" ? value.trim().toLowerCase() : undefined;
  } catch {
    return undefined;
  }
};

export function createSyncServer(config: SyncConfig, options: Options = {}): SyncServer {
  const now = options.now ?? Date.now;
  const db = openDatabase(config.databaseURL);
  const store = new SyncStore(db);
  const mailer = options.mailer ?? (config.email ? smtpMailer(config.email.smtpURL, config.email.from) : undefined);
  const auth = makeAuth(config, db, config.email ? mailer : undefined);
  const limiter = new RateLimiter(now);
  const self = new URL(config.publicURL).origin;
  const allowed = new Set([self, ...config.editorOrigins]);
  const ready = (async () => {
    const { runMigrations } = await getMigrations(auth.options);
    await runMigrations();
    await migrate(db);
  })();

  const clientAddress = (req: IncomingMessage) => {
    if (config.trustProxy) {
      const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0]?.trim();
      if (forwarded) return forwarded;
    }
    return req.socket.remoteAddress ?? "unknown";
  };

  const limited = (res: ServerResponse, cors: Record<string, string>, keys: string[], rule: Rule) => {
    for (const key of keys) {
      const result = limiter.hit(key, rule);
      if (!result.allowed) {
        json(res, 429, { error: "Too many tries. Wait a little and try again." }, { ...cors, "retry-after": String(result.retryAfter) });
        return true;
      }
    }
    return false;
  };

  const sessionOf = async (req: IncomingMessage) => {
    const headers = new Headers();
    if (req.headers.cookie) headers.set("cookie", req.headers.cookie);
    return auth.api.getSession({ headers });
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    await ready;
    const url = new URL(req.url ?? "/", self);
    const method = (req.method ?? "GET").toUpperCase();
    const origin = req.headers.origin;
    const cors: Record<string, string> = { vary: "Origin", "x-content-type-options": "nosniff" };
    if (origin && config.editorOrigins.includes(origin)) {
      cors["access-control-allow-origin"] = origin;
      cors["access-control-allow-credentials"] = "true";
    }

    if (method === "OPTIONS") {
      if (!cors["access-control-allow-origin"]) return json(res, 403, { error: "This address is not allowed." }, cors);
      res.writeHead(204, {
        ...cors,
        "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
        "access-control-allow-headers": `content-type, ${SYNC_HEADER}`,
        "access-control-max-age": "600",
      });
      return res.end();
    }

    const ip = clientAddress(req);
    if (url.pathname === "/health") return json(res, 200, { ok: true }, cors);

    const changes = !["GET", "HEAD"].includes(method);
    const isAuth = url.pathname.startsWith("/api/auth/");
    const isApi = url.pathname.startsWith("/v1/");
    if (!isAuth && !isApi) return json(res, 404, { error: "Not found." }, cors);

    // CSRF: a strict Origin check on every change, and the custom header on every API call and every change.
    if (changes && (!origin || !allowed.has(origin))) return json(res, 403, { error: "This request did not come from the editor." }, cors);
    if (origin && !allowed.has(origin)) return json(res, 403, { error: "This address is not allowed." }, cors);
    const needsHeader = (isApi && url.pathname !== "/v1/methods") || (isAuth && changes);
    if (needsHeader && req.headers[SYNC_HEADER] !== "1") return json(res, 403, { error: "This request did not come from the editor." }, cors);

    let body: Buffer = Buffer.alloc(0);
    if (changes) {
      try {
        body = await readBody(req, isApi ? LIMITS.bodyBytes : 16_000);
      } catch (error) {
        if (error instanceof TooLarge) return json(res, 413, { error: "That is too large to sync." }, cors);
        throw error;
      }
    }

    // Rate limits.
    const signIn = url.pathname === "/api/auth/email-otp/send-verification-otp" || url.pathname === "/api/auth/sign-in/social";
    const code = url.pathname === "/api/auth/sign-in/email-otp" || url.pathname === "/api/auth/email-otp/check-verification-otp";
    const email = signIn || code ? emailIn(body) : undefined;
    if (signIn && limited(res, cors, [`in:ip:${ip}`, ...(email ? [`in:email:${email}`] : [])], config.limits.signIn)) return;
    if (code && limited(res, cors, [`code:ip:${ip}`, ...(email ? [`code:email:${email}`] : [])], config.limits.code)) return;
    if (!signIn && !code && limited(res, cors, [`api:ip:${ip}`], config.limits.api)) return;

    if (isAuth) {
      // Only the routes Cobble uses. Email and password, account linking and the rest stay closed.
      const route = url.pathname.slice("/api/auth".length);
      const open = ["/get-session", "/sign-out", "/sign-in/social", "/email-otp/send-verification-otp", "/sign-in/email-otp", "/ok"];
      if (!open.includes(route) && !route.startsWith("/callback/")) return json(res, 404, { error: "Not found." }, cors);
      if (route === "/email-otp/send-verification-otp" || route === "/sign-in/email-otp") {
        if (!config.email) return json(res, 404, { error: "Email codes are not set up on this server." }, cors);
        try {
          const parsed = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
          if (route === "/email-otp/send-verification-otp" && parsed.type !== "sign-in") return json(res, 400, { error: "Only sign-in codes are sent." }, cors);
        } catch {
          return json(res, 400, { error: "That is not JSON." }, cors);
        }
      }
      if (route === "/sign-in/social") {
        // Where the browser lands afterwards must be the editor (or this server): no open redirect.
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
        } catch {
          return json(res, 400, { error: "That is not JSON." }, cors);
        }
        for (const key of ["callbackURL", "errorCallbackURL", "newUserCallbackURL"]) {
          const value = parsed[key];
          if (value === undefined) continue;
          let target: URL | undefined;
          try {
            target = typeof value === "string" ? new URL(value) : undefined;
          } catch {
            target = undefined;
          }
          if (!target || !allowed.has(target.origin)) return json(res, 403, { error: "Sign-in can only return to the editor." }, cors);
        }
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (value === undefined || name === "host") continue;
        headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      }
      const request = new Request(url, { method, headers, body: changes ? new Uint8Array(body) : undefined });
      const response = await auth.handler(request);
      const out: Record<string, string | string[]> = { ...cors, "cache-control": "no-store" };
      response.headers.forEach((value, name) => {
        if (name === "set-cookie" || name.startsWith("access-control-")) return;
        out[name] = value;
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) out["set-cookie"] = cookies;
      res.writeHead(response.status, out);
      return res.end(Buffer.from(await response.arrayBuffer()));
    }

    // /v1
    if (url.pathname === "/v1/methods" && method === "GET") return json(res, 200, methodsOf(config), cors);

    const session = await sessionOf(req);
    if (!session) return json(res, 401, { error: "Sign in to sync." }, cors);
    const userId = session.user.id;

    if (url.pathname === "/v1/me" && method === "GET") {
      return json(res, 200, { user: { id: userId, email: session.user.email, name: session.user.name } }, cors);
    }

    if (url.pathname === "/v1/records" && method === "GET") {
      const since = Math.max(0, Math.floor(Number(url.searchParams.get("since") ?? 0)) || 0);
      return json(res, 200, await store.list(userId, since), cors);
    }

    if (url.pathname === "/v1/records" && method === "POST") {
      let parsed: { records?: unknown };
      try {
        parsed = JSON.parse(body.toString("utf8")) as { records?: unknown };
      } catch {
        return json(res, 400, { error: "That is not JSON." }, cors);
      }
      if (!Array.isArray(parsed.records)) return json(res, 400, { error: "Send { records: [...] }." }, cors);
      if (parsed.records.length > LIMITS.batch) return json(res, 413, { error: `Send at most ${LIMITS.batch} records at a time.` }, cors);
      const results = [];
      for (const raw of parsed.records) {
        const checked = checkRecord(raw);
        if (!checked.ok) {
          const ref = raw && typeof raw === "object" ? { kind: (raw as SyncRecord).kind, id: (raw as SyncRecord).id } : {};
          results.push({ ...ref, status: "refused", error: checked.error });
          continue;
        }
        const result = await store.put(userId, checked.value, now());
        results.push(result.status === "refused" ? { kind: checked.value.kind, id: checked.value.id, ...result } : result);
      }
      return json(res, 200, { results }, cors);
    }

    if (url.pathname === "/v1/export" && method === "GET") {
      const [user] = await db.all<Record<string, unknown>>(`SELECT "id", "email", "name", "createdAt" FROM "user" WHERE "id" = ?`, [userId]);
      const accounts = await db.all<Record<string, unknown>>(`SELECT "providerId", "createdAt" FROM "account" WHERE "userId" = ?`, [userId]);
      const data = await store.export(userId);
      return json(
        res,
        200,
        { exportedAt: new Date(now()).toISOString(), user, signInMethods: accounts, ...data },
        { ...cors, "content-disposition": 'attachment; filename="cobble-sync-export.json"' },
      );
    }

    if (url.pathname === "/v1/account" && method === "DELETE") {
      const email = session.user.email;
      await db.tx(async (sql) => {
        await store.removeUser(sql, userId);
        await sql.run(`DELETE FROM "session" WHERE "userId" = ?`, [userId]);
        await sql.run(`DELETE FROM "account" WHERE "userId" = ?`, [userId]);
        await sql.run(`DELETE FROM "verification" WHERE "identifier" LIKE ?`, [`%-otp-${email}`]);
        await sql.run(`DELETE FROM "user" WHERE "id" = ?`, [userId]);
      });
      const secure = !isLocalhost(config.publicURL);
      const name = `${secure ? "__Secure-" : ""}cobble.session_token`;
      return json(res, 200, { deleted: true }, { ...cors, "set-cookie": `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}` });
    }

    return json(res, 404, { error: "Not found." }, cors);
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error("[sync] request failed", error);
      if (!res.headersSent) json(res, 500, { error: "Something went wrong on the sync server." });
      else res.end();
    });
  });

  const purge = (at = now()) => store.purgeHistory(at, HISTORY_MS);
  const timer = setInterval(() => void ready.then(() => purge()).catch((error: unknown) => console.error("[sync] purge failed", error)), options.purgeEveryMs ?? 60 * 60_000);
  timer.unref();

  return {
    server,
    db,
    store,
    auth,
    purge: async (at) => {
      await ready;
      return purge(at);
    },
    listen: () =>
      new Promise((resolve, reject) => {
        ready.then(() => {
          server.once("error", reject);
          server.listen(config.port, config.host, () => {
            const address = server.address();
            resolve(typeof address === "object" && address ? `http://${config.host}:${address.port}` : config.publicURL);
          });
        }, reject);
      }),
    close: async () => {
      clearInterval(timer);
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
      await db.close();
    },
  };
}
