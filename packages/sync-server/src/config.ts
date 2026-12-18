import type { Rule } from "./rate-limit";

/** Everything the server reads from the environment. Each sign-in method is on only when its variables are set. */
export interface SyncConfig {
  port: number;
  host: string;
  /** Where the server is reached from the browser, e.g. https://sync.example.com. OAuth callbacks hang off it. */
  publicURL: string;
  /** Signs sessions. At least 32 characters. */
  secret: string;
  databaseURL?: string;
  /** Editor origins allowed to call the server with credentials. */
  editorOrigins: string[];
  email?: { smtpURL: string; from: string };
  google?: { clientId: string; clientSecret: string };
  github?: { clientId: string; clientSecret: string };
  /** Read the client address from X-Forwarded-For (set only behind your own proxy). */
  trustProxy: boolean;
  limits: { signIn: Rule; code: Rule; api: Rule };
}

export const DEFAULT_LIMITS: SyncConfig["limits"] = {
  // Asking for a code, or starting Google or GitHub sign-in: per address and per email.
  signIn: { windowMs: 15 * 60_000, max: 10 },
  // Entering a code: per address and per email. Each code also allows only 5 tries.
  code: { windowMs: 15 * 60_000, max: 10 },
  // Everything else.
  api: { windowMs: 60_000, max: 300 },
};

const list = (raw: string | undefined) => (raw ?? "").split(",").map((item) => item.trim()).filter(Boolean);

function origin(raw: string, name: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} has an address that is not a URL: ${raw}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`${name} must use http or https: ${raw}`);
  return url.origin;
}

const rule = (env: NodeJS.ProcessEnv, name: string, fallback: Rule): Rule => {
  const max = Number(env[`RATE_LIMIT_${name}_MAX`]);
  const windowMs = Number(env[`RATE_LIMIT_${name}_WINDOW_SECONDS`]) * 1000;
  return { max: Number.isFinite(max) && max > 0 ? max : fallback.max, windowMs: Number.isFinite(windowMs) && windowMs > 0 ? windowMs : fallback.windowMs };
};

export function readConfig(env: NodeJS.ProcessEnv = process.env): SyncConfig {
  const port = Number(env.PORT ?? env.COBBLE_SYNC_PORT ?? 8787);
  const host = env.HOST ?? "127.0.0.1";
  const publicURL = origin(env.COBBLE_SYNC_PUBLIC_URL ?? env.BETTER_AUTH_URL ?? `http://localhost:${port}`, "COBBLE_SYNC_PUBLIC_URL");
  const secret = env.COBBLE_SYNC_SECRET ?? env.BETTER_AUTH_SECRET ?? "";
  if (secret.length < 32) throw new Error("Set COBBLE_SYNC_SECRET to a random value of at least 32 characters (openssl rand -base64 32).");
  const editorOrigins = list(env.COBBLE_EDITOR_ORIGINS).map((item) => origin(item, "COBBLE_EDITOR_ORIGINS"));
  if (!editorOrigins.length) throw new Error("Set COBBLE_EDITOR_ORIGINS to the editor's address, for example https://cobble.example.com.");
  const both = (a?: string, b?: string) => (a && b ? true : false);
  return {
    port,
    host,
    publicURL,
    secret,
    databaseURL: env.DATABASE_URL || undefined,
    editorOrigins,
    email: both(env.SMTP_URL, env.MAIL_FROM) ? { smtpURL: env.SMTP_URL!, from: env.MAIL_FROM! } : undefined,
    google: both(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET) ? { clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET! } : undefined,
    github: both(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET) ? { clientId: env.GITHUB_CLIENT_ID!, clientSecret: env.GITHUB_CLIENT_SECRET! } : undefined,
    trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
    limits: {
      signIn: rule(env, "SIGN_IN", DEFAULT_LIMITS.signIn),
      code: rule(env, "CODE", DEFAULT_LIMITS.code),
      api: rule(env, "API", DEFAULT_LIMITS.api),
    },
  };
}

/** Which sign-in methods are on. This is all the editor is told. */
export function methodsOf(config: SyncConfig) {
  return { emailCode: Boolean(config.email), google: Boolean(config.google), github: Boolean(config.github) };
}

export function isLocalhost(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}
