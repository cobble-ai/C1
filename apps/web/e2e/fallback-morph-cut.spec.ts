import { test } from "@playwright/test";
import { registerMorphCutTests } from "./morph-cut-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// Without WebGPU the CPU reference analyses the cut and renders every frame of the span.
registerMorphCutTests(true);
