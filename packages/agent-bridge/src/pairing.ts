import { timingSafeEqual } from "node:crypto";

export type PairReason = "missing" | "wrong" | "used" | "not_armed";

export type PairDecision =
  | { ok: true }
  | { ok: false; reason: PairReason };

const MIN_TOKEN_LENGTH = 16;

function asBuffer(value: string): Buffer {
  return Buffer.from(value);
}

function same(left: string, right: string): boolean {
  const a = asBuffer(left);
  const b = asBuffer(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * The editor shows a token. The companion is started with that same token.
 * The token lives in memory for this process. It is not written anywhere.
 * A wrong token is refused. A second editor is refused while one pairing is held.
 */
export class PairingGate {
  private armed: string | null = null;
  private held = false;

  arm(token: string): void {
    const value = token.trim();
    if (value.length < MIN_TOKEN_LENGTH || /[\r\n]/.test(value)) {
      throw new Error(
        `The pairing token must be at least ${MIN_TOKEN_LENGTH} characters with no line breaks.`,
      );
    }
    this.armed = value;
    this.held = false;
  }

  /** Editor WebSocket. One holder at a time. A mismatch does not consume the token. */
  claim(token: string | undefined | null): PairDecision {
    if (!this.armed) return { ok: false, reason: "not_armed" };
    if (!token) return { ok: false, reason: "missing" };
    if (!same(token, this.armed)) return { ok: false, reason: "wrong" };
    if (this.held) return { ok: false, reason: "used" };
    this.held = true;
    return { ok: true };
  }

  /** The paired tab disconnected, so the same on-screen token may connect again. */
  release(): void {
    this.held = false;
  }

  /** HTTP and stdio clients. Does not consume the one editor slot. */
  matches(token: string | undefined | null): boolean {
    if (!this.armed || !token) return false;
    return same(token, this.armed);
  }

  get isArmed(): boolean {
    return this.armed !== null;
  }
}
