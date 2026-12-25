import { test } from "@playwright/test";
import { registerVrVideoTests } from "./vr-video-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// Runs under the gpu project. The fallback-nowebgpu / fallback-software projects run the same flow from fallback-vr-video.spec.ts.
registerVrVideoTests();
