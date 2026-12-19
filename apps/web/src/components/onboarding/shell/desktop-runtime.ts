/** True inside the Electron shell (the preload sets `window.openreel.platform`). */
export function isDesktopRuntime(): boolean {
  return typeof window !== "undefined" && window.openreel?.platform === "desktop";
}
