import { mailCatcher } from "./mail-catcher";
import { createSyncServer, type SyncServer } from "../src/server";
import { readConfig, type SyncConfig } from "../src/config";

export const EDITOR = "http://localhost:5999";
export const SECRET = "test-secret-test-secret-test-secret-0123";

export { mailCatcher };
export type Catcher = Awaited<ReturnType<typeof mailCatcher>>;

export function testConfig(extra: Record<string, string> = {}): SyncConfig {
  return readConfig({
    PORT: "0",
    HOST: "127.0.0.1",
    COBBLE_SYNC_SECRET: SECRET,
    COBBLE_EDITOR_ORIGINS: EDITOR,
    DATABASE_URL: ":memory:",
    MAIL_FROM: "Cobble <codes@cobble.test>",
    ...extra,
  });
}

export async function startServer(config: SyncConfig, now?: () => number): Promise<{ sync: SyncServer; base: string }> {
  const sync = createSyncServer(config, { now });
  const base = await sync.listen();
  // The public address must match where the browser reaches the server; tests reach it on the random port.
  return { sync, base };
}

/** A browser-like client: keeps cookies, sends the editor's Origin and the sync header. */
export class Client {
  cookies = new Map<string, string>();
  constructor(readonly base: string, readonly origin = EDITOR, readonly header = true) {}

  async request(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = { ...extra };
    if (this.origin) headers.origin = this.origin;
    if (this.header) headers["x-cobble-sync"] = "1";
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const response = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (!value || /max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await response.text();
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: response.status, data, headers: response.headers };
  }

  async signIn(mail: Catcher, email: string) {
    const before = mail.messages.length;
    const sent = await this.request("POST", "/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
    if (sent.status !== 200) throw new Error(`send failed ${sent.status} ${JSON.stringify(sent.data)}`);
    const otp = await mail.codeFor(email, before);
    const signed = await this.request("POST", "/api/auth/sign-in/email-otp", { email, otp });
    if (signed.status !== 200) throw new Error(`sign-in failed ${signed.status} ${JSON.stringify(signed.data)}`);
    return signed.data as { user: { id: string } };
  }
}

export const style = (id: string, name: string, updatedAt: number) => ({
  kind: "style" as const,
  id,
  updatedAt,
  data: { id, name, values: { wordsPerCaption: 3 }, basis: {}, sources: [], createdAt: 1, updatedAt },
});
