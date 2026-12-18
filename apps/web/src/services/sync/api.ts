import type { SyncRecord } from "./records";

/** Talks to a sync server the person runs. Every call sends the session cookie and the sync header. */

export interface Methods {
  emailCode: boolean;
  google: boolean;
  github: boolean;
}

export interface SyncUser {
  id: string;
  email: string;
  name: string;
}

export type PushResult =
  | { status: "applied"; record: SyncRecord }
  | { status: "stale"; record: SyncRecord }
  | { status: "refused"; kind?: string; id?: string; error: string };

export class SyncHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** The network is not there (offline, server down, blocked). */
export class SyncOfflineError extends Error {}

export function syncUrlFromEnv(): string | null {
  const raw = (import.meta.env.VITE_COBBLE_SYNC_URL as string | undefined)?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

export class SyncApi {
  constructor(readonly base: string, private readonly doFetch: typeof fetch = (...args) => fetch(...args)) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.doFetch(this.base + path, {
        method,
        credentials: "include",
        headers: { "x-cobble-sync": "1", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new SyncOfflineError("The sync server cannot be reached.");
    }
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      const message = (data as { error?: string; message?: string } | null)?.error ?? (data as { message?: string } | null)?.message ?? `The sync server said ${response.status}.`;
      throw new SyncHttpError(response.status, message);
    }
    return data as T;
  }

  methods() {
    return this.call<Methods>("GET", "/v1/methods");
  }

  /** The signed-in user, or null when signed out. */
  async me(): Promise<SyncUser | null> {
    try {
      return (await this.call<{ user: SyncUser }>("GET", "/v1/me")).user;
    } catch (error) {
      if (error instanceof SyncHttpError && error.status === 401) return null;
      throw error;
    }
  }

  pull(since: number) {
    return this.call<{ records: Array<SyncRecord & { rev: number }>; cursor: number; more: boolean }>("GET", `/v1/records?since=${since}`);
  }

  push(records: SyncRecord[]) {
    return this.call<{ results: PushResult[] }>("POST", "/v1/records", { records });
  }

  sendCode(email: string) {
    return this.call<unknown>("POST", "/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
  }

  signInWithCode(email: string, otp: string) {
    return this.call<unknown>("POST", "/api/auth/sign-in/email-otp", { email, otp });
  }

  /** Starts Google or GitHub sign-in. Returns the provider's page to open. */
  async social(provider: "google" | "github", callbackURL: string): Promise<string> {
    const data = await this.call<{ url?: string }>("POST", "/api/auth/sign-in/social", { provider, callbackURL, errorCallbackURL: callbackURL });
    if (!data.url) throw new SyncHttpError(500, "The sync server did not say where to sign in.");
    return data.url;
  }

  signOut() {
    return this.call<unknown>("POST", "/api/auth/sign-out", {});
  }

  exportData() {
    return this.call<unknown>("GET", "/v1/export");
  }

  deleteAccount() {
    return this.call<unknown>("DELETE", "/v1/account");
  }
}
