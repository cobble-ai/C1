import { test } from "@playwright/test";
import { registerOpticalFlowTests } from "./optical-flow-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// Without WebGPU the CPU reference renders every interpolated frame, in the preview and in the export.
registerOpticalFlowTests(true);
