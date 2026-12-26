import { test } from "@playwright/test";
import { registerUltraKeyTests } from "./ultra-key-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// fallback-nowebgpu and fallback-software projects: Ultra Key must key real green-screen footage through
// the Canvas2D fallback renderer path too (same VideoEffectsEngine canvas passes, no WebGPU involved).
test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.project.name !== "fallback-nowebgpu") return;
  await page.addInitScript(() => {
    try {
      delete (Navigator.prototype as unknown as { gpu?: unknown }).gpu;
    } catch {
      /* non-configurable on this build; requestAdapter() is still null */
    }
  });
});

registerUltraKeyTests();
