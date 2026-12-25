import { test } from "@playwright/test";
import { registerUltraKeyTests } from "./ultra-key-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// Runs under the gpu project. The fallback-nowebgpu / fallback-software projects run the same flow from fallback-ultra-key.spec.ts.
registerUltraKeyTests();
