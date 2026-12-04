import { describe, expect, it } from "vitest";
import { PairingGate, proof } from "./pairing";

const TOKEN = "editor-shown-token-0123456789";

describe("pairing", () => {
  it("refuses a wrong token and does not consume the real one", () => {
    const gate = new PairingGate();
    gate.arm(TOKEN);

    expect(gate.claim("wrong-token-but-long-enough")).toEqual({ ok: false, reason: "wrong" });
    expect(gate.claim("")).toEqual({ ok: false, reason: "missing" });
    expect(gate.matches("wrong-token-but-long-enough")).toBe(false);
    expect(gate.matches(undefined)).toBe(false);

    expect(gate.claim(TOKEN)).toEqual({ ok: true });
  });

  it("refuses a second editor while the token is already held", () => {
    const gate = new PairingGate();
    gate.arm(TOKEN);
    expect(gate.claim(TOKEN).ok).toBe(true);
    expect(gate.claim(TOKEN)).toEqual({ ok: false, reason: "used" });
    expect(gate.matches(TOKEN)).toBe(true);
  });

  it("pairs once with the token; after the tab drops only the session key pairs again", () => {
    // Was "lets the same on-screen token reconnect": the audit (M6, N9) rates a reusable token a finding.
    const gate = new PairingGate();
    gate.arm(TOKEN);
    const first = gate.challengeKey();
    expect(first).toEqual({ mode: "token", key: TOKEN });
    expect(gate.claimProof("token", true, "e".repeat(32), "c".repeat(32)).ok).toBe(true);
    gate.release();
    expect(gate.claim(TOKEN)).toEqual({ ok: false, reason: "used" });
    const again = gate.challengeKey();
    expect(again).toEqual({ mode: "session", key: proof(TOKEN, "session", "e".repeat(32), "c".repeat(32)) });
    expect(gate.claimProof("session", true, "a".repeat(32), "b".repeat(32)).ok).toBe(true);
  });

  it("locks after five wrong guesses, and the right token waits too", () => {
    const gate = new PairingGate();
    gate.arm(TOKEN);
    for (let i = 0; i < 5; i += 1) expect(gate.check(`wrong-guess-number-${i}`).ok).toBe(false);
    expect(gate.check(TOKEN)).toEqual({ ok: false, reason: "locked" });
  });

  it("refuses the previous token after a new one is armed", () => {
    const gate = new PairingGate();
    gate.arm(TOKEN);
    gate.arm("a-different-token-from-the-editor");
    expect(gate.claim(TOKEN)).toEqual({ ok: false, reason: "wrong" });
    expect(gate.claim("a-different-token-from-the-editor").ok).toBe(true);
  });

  it("refuses to arm a short token", () => {
    const gate = new PairingGate();
    expect(() => gate.arm("short")).toThrow(/at least 16/);
    expect(gate.claim(TOKEN)).toEqual({ ok: false, reason: "not_armed" });
  });
});
