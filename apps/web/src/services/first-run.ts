/** The setup screen: shown under `pnpm cobble` until its three steps are done once, then never again. */
const KEY = "cobble-first-run-done";

export function firstRunDone(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}

export function finishFirstRun(): void {
  try { localStorage.setItem(KEY, "1"); } catch { /* shown again next time */ }
}

/** Started by `pnpm cobble` (or a test that asks for it), and not done yet. */
export function firstRunDue(): boolean {
  const wanted = import.meta.env?.VITE_COBBLE === "1" || new URLSearchParams(window.location.search).has("firstRun");
  return wanted && !firstRunDone();
}
