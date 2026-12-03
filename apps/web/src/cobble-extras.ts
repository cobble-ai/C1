/** OpenReel features that are not part of the Cobble first cut. Off unless turned on. */

export function showOpenReelExtras(): boolean {
  try {
    return window.localStorage.getItem("cobble-show-openreel-extras") === "1";
  } catch {
    return false;
  }
}
