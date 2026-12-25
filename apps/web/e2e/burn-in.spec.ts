import { test } from "@playwright/test";
import { registerBurnInTests } from "./burn-in-lib";
import { showExtras } from "./helpers";

// These controls are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// Runs under the gpu project. The fallback-nowebgpu / fallback-software projects run the same flow from
// fallback-burn-in.spec.ts (they only match fallback-*.spec.ts).
registerBurnInTests();
