import { test } from "@playwright/test";
import { registerTimeEffectTests } from "./time-effects-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// Runs under the gpu project. The fallback-nowebgpu / fallback-software projects run the same flows from
// fallback-time-effects.spec.ts (they only match fallback-*.spec.ts).
registerTimeEffectTests();
