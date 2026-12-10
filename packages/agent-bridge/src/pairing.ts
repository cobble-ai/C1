import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type PairReason = "missing" | "wrong" | "used" | "not_armed" | "locked" | "expired";

export type PairDecision =
  | { ok: true }
  | { ok: false; reason: PairReason };

const MIN_TOKEN_LENGTH = 16;
/** A token is good for this long after the companion is started with it. */
export const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** Wrong guesses allowed before the gate locks. */
const FREE_FAILURES = 5;
const FIRST_LOCK_MS = 5_000;
const LONGEST_LOCK_MS = 5 * 60_000;

function same(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * The proof both ends compute in the editor handshake. HMAC-SHA256 over the
 * role and both nonces, keyed by the shared secret, as lowercase hex. The
 * editor computes the same thing with WebCrypto (apps/web/src/agent-bridge/handshake.ts).
 */
export function proof(key: string, role: "companion" | "editor" | "session", editorNonce: string, companionNonce: string): string {
  return createHmac("sha256", key).update(`${role}|${editorNonce}|${companionNonce}`).digest("hex");
}

export function nonce(): string {
  return randomBytes(16).toString("hex");
}

/**
 * The editor shows a token. The companion is started with that same token.
 * The token lives in memory for this process and is not written anywhere.
 *
 * - The editor socket pairs once with the token. That pairing derives a
 *   session key, and only the session key can pair again after a drop.
 * - The editor's handshake never sends the token: each side proves it holds
 *   the secret with an HMAC over fresh nonces (see EditorRelay).
 * - HTTP clients send the token as a Bearer. It expires TOKEN_LIFETIME_MS
 *   after it was armed.
 * - After FREE_FAILURES wrong attempts of any kind, everything is refused for
 *   a while, doubling each time up to LONGEST_LOCK_MS.
 */
export class PairingGate {
  private armed: string | null = null;
  private armedAt = 0;
  private held = false;
  private consumed = false;
  private session: string | null = null;
  private failures = 0;
  private lockedUntil = 0;
  private lockMs = FIRST_LOCK_MS;

  arm(token: string): void {
    const value = token.trim();
    if (value.length < MIN_TOKEN_LENGTH || /[\r\n]/.test(value)) {
      throw new Error(
        `The pairing token must be at least ${MIN_TOKEN_LENGTH} characters with no line breaks.`,
      );
    }
    this.armed = value;
    this.armedAt = Date.now();
    this.held = false;
    this.consumed = false;
    this.session = null;
  }

  /**
   * Give the gate a new token without dropping what is paired now. `pnpm cobble`
   * does this each time the editor tab goes away, so the next tab (a reload, or
   * tomorrow) pairs with a fresh one-time token, and before a token runs out.
   */
  rotate(token: string): void {
    if (!this.held) {
      this.arm(token);
      return;
    }
    const session = this.session;
    this.arm(token);
    this.held = true;
    // The paired tab can still come back with its session key; the new token is unused.
    this.session = session;
  }

  private locked(): boolean {
    return Date.now() < this.lockedUntil;
  }

  private expired(): boolean {
    return this.armed !== null && Date.now() - this.armedAt > TOKEN_LIFETIME_MS;
  }

  private failed(): void {
    this.failures += 1;
    if (this.failures >= FREE_FAILURES) {
      this.lockedUntil = Date.now() + this.lockMs;
      this.lockMs = Math.min(LONGEST_LOCK_MS, this.lockMs * 2);
      this.failures = 0;
    }
  }

  private succeeded(): void {
    this.failures = 0;
    this.lockMs = FIRST_LOCK_MS;
  }

  /** Why nothing can pair right now, or null. Checked before any secret is compared. */
  private blocked(): PairReason | null {
    if (!this.armed) return "not_armed";
    if (this.locked()) return "locked";
    if (this.expired()) return "expired";
    return null;
  }

  /**
   * Pair by presenting the token itself (a client that is not the editor, such
   * as a test). One time only, and one holder at a time.
   */
  claim(token: string | undefined | null): PairDecision {
    const blocked = this.blocked();
    if (blocked) return { ok: false, reason: blocked };
    if (!token) {
      this.failed();
      return { ok: false, reason: "missing" };
    }
    if (!same(token, this.armed!)) {
      this.failed();
      return { ok: false, reason: "wrong" };
    }
    if (this.held || this.consumed) return { ok: false, reason: "used" };
    this.succeeded();
    this.held = true;
    this.consumed = true;
    return { ok: true };
  }

  /**
   * The secret the next editor handshake must prove: the token before the
   * first pairing, the session key after it. Null when nothing can pair.
   */
  challengeKey(): { mode: "token" | "session"; key: string } | { refused: PairReason } {
    const blocked = this.blocked();
    if (blocked) return { refused: blocked };
    if (this.held) return { refused: "used" };
    if (!this.consumed) return { mode: "token", key: this.armed! };
    if (this.session) return { mode: "session", key: this.session };
    return { refused: "used" };
  }

  /** Finish an editor handshake. `valid` is whether the editor's proof matched. */
  claimProof(mode: "token" | "session", valid: boolean, editorNonce: string, companionNonce: string): PairDecision {
    const blocked = this.blocked();
    if (blocked) return { ok: false, reason: blocked };
    if (!valid) {
      this.failed();
      return { ok: false, reason: "wrong" };
    }
    if (this.held) return { ok: false, reason: "used" };
    if (mode === "token") {
      if (this.consumed) return { ok: false, reason: "used" };
      this.consumed = true;
      this.session = proof(this.armed!, "session", editorNonce, companionNonce);
    }
    this.succeeded();
    this.held = true;
    return { ok: true };
  }

  /** The paired tab disconnected. Only the session key can pair again. */
  release(): void {
    this.held = false;
  }

  /** HTTP clients. Does not use the editor slot. Wrong guesses count toward the lock. */
  check(token: string | undefined | null): PairDecision {
    const blocked = this.blocked();
    if (blocked) return { ok: false, reason: blocked };
    if (!token || !same(token, this.armed!)) {
      this.failed();
      return { ok: false, reason: token ? "wrong" : "missing" };
    }
    this.succeeded();
    return { ok: true };
  }

  /** Whether this token would be accepted now. Does not count a failure. */
  matches(token: string | undefined | null): boolean {
    if (this.blocked() || !token) return false;
    return same(token, this.armed!);
  }

  get isArmed(): boolean {
    return this.armed !== null;
  }
}
