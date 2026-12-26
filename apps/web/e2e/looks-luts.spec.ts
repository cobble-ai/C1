import { test } from "@playwright/test";
import { registerLooksLutsTests } from "./looks-luts-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// Runs under the gpu project. The fallback-nowebgpu / fallback-software projects run the same flow from
// fallback-looks-luts.spec.ts (they only match fallback-*.spec.ts).
registerLooksLutsTests();
