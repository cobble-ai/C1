/** A fixed-window counter per key, in memory. One server process; behind several, put the limit in the proxy too. */
export interface Rule {
  windowMs: number;
  max: number;
}

export class RateLimiter {
  private hits = new Map<string, { start: number; count: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  /** Count one hit. Returns how long to wait, in seconds, when over the limit. */
  hit(key: string, rule: Rule): { allowed: true } | { allowed: false; retryAfter: number } {
    const at = this.now();
    let entry = this.hits.get(key);
    if (!entry || at - entry.start >= rule.windowMs) {
      entry = { start: at, count: 0 };
      this.hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > rule.max) return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.start + rule.windowMs - at) / 1000)) };
    if (this.hits.size > 50_000) this.sweep(at, rule.windowMs);
    return { allowed: true };
  }

  private sweep(at: number, windowMs: number) {
    for (const [key, entry] of this.hits) if (at - entry.start >= windowMs) this.hits.delete(key);
  }
}
