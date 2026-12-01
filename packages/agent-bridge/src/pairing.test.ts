import { describe, expect, it } from "vitest";
import { PairingGate } from "./pairing";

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

  it("lets the same on-screen token reconnect after the tab drops", () => {
    const gate = new PairingGate();
    gate.arm(TOKEN);
    expect(gate.claim(TOKEN).ok).toBe(true);
    gate.release();
    expect(gate.claim(TOKEN).ok).toBe(true);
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
