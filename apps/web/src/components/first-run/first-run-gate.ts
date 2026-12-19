import { useProfileStore } from "../../stores/profile-store";

/** Settings > Run setup again (and tests) dispatch this on window to show the first run again. */
export const SHOW_FIRST_RUN = "cobble:first-run";

/**
 * Whether the first run is due in this browser. Test builds (VITE_OPENREEL_E2E) leave it out unless the address asks
 * for it with `?welcome`, so the older specs, which start at Home, run unchanged. The real build always shows it once.
 */
export function firstRunDue(): boolean {
  if (useProfileStore.getState().firstRunDone) return false;
  if (import.meta.env?.VITE_OPENREEL_E2E === "1") {
    return typeof window !== "undefined" && new URLSearchParams(window.location.search).has("welcome");
  }
  return true;
}

export function runSetupAgain(): void {
  useProfileStore.getState().runAgain();
  window.dispatchEvent(new Event(SHOW_FIRST_RUN));
}
