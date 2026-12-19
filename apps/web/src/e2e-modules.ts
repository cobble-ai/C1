/**
 * Production e2e builds only (VITE_OPENREEL_E2E=1): the e2e specs reach app modules by their source path
 * (`import("/src/stores/project-store.ts")`), which only the dev server can answer. Against a built site, small shim
 * files at those paths (scripts/e2e-module-shims.mjs) ask this registry for the bundle's own module instance, so a
 * spec sees the same stores the app uses. Never part of a normal build.
 */
const modules = import.meta.glob([
  "./{stores,agent-bridge,video-plan,utils,services}/**/*.{ts,tsx}",
  "!./**/*.test.{ts,tsx}",
  "!./**/*.d.ts",
]);

export function installE2EModules(): void {
  (window as unknown as { __cobbleE2EModule?: (path: string) => Promise<unknown> }).__cobbleE2EModule = (path: string) => {
    const key = `./${path.replace(/^\/src\//, "")}`;
    const load = modules[key];
    if (!load) return Promise.reject(new Error(`No e2e module for ${path}`));
    return load();
  };
}
