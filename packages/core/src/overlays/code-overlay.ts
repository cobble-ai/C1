export const OVERLAY_CODE_LIMIT = 20_000;
export const OVERLAY_FRAME_MS = 50;

export interface CodeOverlay {
  id: string;
  start: number;
  duration: number;
  code: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type OverlayFrame = { svg: string } | { error: string };

function runSandboxed(expression: string, sandbox: Record<string, unknown>): unknown {
  const vm = (globalThis as { process?: { getBuiltinModule?: (name: string) => { runInNewContext: (code: string, sandbox: Record<string, unknown>, options: { timeout: number }) => unknown } } }).process?.getBuiltinModule?.("node:vm");
  if (vm) return vm.runInNewContext(`"use strict"; ${expression}`, sandbox, { timeout: OVERLAY_FRAME_MS });
  const names = Object.keys(sandbox);
  const fn = new Function(...names, `"use strict"; return (${expression});`) as (...args: unknown[]) => unknown;
  return fn(...names.map((name) => sandbox[name]));
}

export function renderOverlay(code: string, time: number): OverlayFrame {
  if (code.length > OVERLAY_CODE_LIMIT) return { error: `The overlay is ${code.length} characters. The limit is ${OVERLAY_CODE_LIMIT}.` };
  if (!Number.isFinite(time) || time < 0) return { error: "Time must be a number of seconds from the start of the overlay." };
  const source = `const frame = (${code}); if (typeof frame !== "function") throw new Error("The overlay must be a function of time."); frame(${time})`;
  const math = Object.create(Math) as Math;
  math.random = () => { throw new Error("unseeded randomness is blocked"); };
  try {
    const svg = runSandboxed(source, {
      Math: math,
      fetch: () => { throw new Error("network is blocked"); },
      localStorage: new Proxy({}, { get() { throw new Error("storage is blocked"); } }),
      Date: { now() { throw new Error("wall clock is blocked"); } },
    });
    if (typeof svg !== "string" || !svg.includes("<svg")) return { error: "The overlay did not return an SVG." };
    return { svg };
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
    return { error: /timed out/i.test(message) ? "The overlay took too long on this frame." : message || "The overlay failed." };
  }
}

export function overlayTime(overlay: CodeOverlay, timelineTime: number): number | null {
  if (timelineTime < overlay.start || timelineTime >= overlay.start + overlay.duration) return null;
  return timelineTime - overlay.start;
}
