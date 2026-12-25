import { test } from "@playwright/test";
import { registerOpticalFlowTests } from "./optical-flow-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

registerOpticalFlowTests(false);
